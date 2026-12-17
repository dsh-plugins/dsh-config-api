export * from './index.js';
export * from './host/profile.js';
export * from './host/store.js';
export * from './host/bridge.js';

import {
  defaultConfigRoutePrefix,
  type ConfigHandle,
  type ConfigTemplate,
  type ConfigValues,
} from './schema.js';
import { ownedScope, type ResourceOwner } from './lifecycle.js';
import { detectProfileDir, type ProfileDetectContext } from './host/profile.js';
import { ConfigStore } from './host/store.js';
import { mountProtectedConfigBridge, type BridgeContextLike } from './host/bridge.js';

export interface HostConfigContextLike extends ResourceOwner, ProfileDetectContext, BridgeContextLike {
  inject?(names: string[], callback: (ctx: HostConfigContextLike) => unknown): unknown;
}

export interface RegisterPluginConfigOptions {
  /** HTTP/SSE bridge route prefix; defaults to `/api/dsh-config/<template.id>`. */
  prefix?: string;
  /** Explicit profile directory override (useful for tests or non-standard layouts). */
  profileDir?: string;
  /** Optional `import.meta.url` of the calling plugin for profile resolution fallback. */
  moduleUrl?: string;
  /** Set `false` to disable mounting the HTTP bridge even if `webServer` becomes available. */
  mountWeb?: boolean;
}

function attachWebBridge(
  ctx: HostConfigContextLike,
  store: ConfigStore,
  prefix: string,
  scope: ReturnType<typeof ownedScope>,
): void {
  if (typeof ctx.inject === 'function') {
    const fork = ctx.inject(['webServer'], (webCtx) => {
      if (scope.disposed) return;
      const off = mountProtectedConfigBridge(webCtx, store, prefix);
      webCtx.effect?.(() => off);
    }) as { dispose?: () => void } | (() => void) | undefined;
    if (typeof fork === 'function') {
      scope.add(fork);
    } else if (fork && typeof fork.dispose === 'function') {
      scope.add(() => fork.dispose!());
    }
    return;
  }

  if (ctx.get?.('webServer') !== undefined) {
    scope.add(mountProtectedConfigBridge(ctx, store, prefix));
  }
}

/**
 * Register a single plugin configuration template on the host.
 *
 * Disk persistence & schema validation activate immediately without requiring
 * `webServer` (so CLI/headless profiles work seamlessly). When `webServer` is
 * present or later becomes available via `ctx.inject(['webServer'], ...)`, the
 * protected HTTP/SSE bridge mounts automatically at `/api/dsh-config/<id>`.
 */
export async function registerPluginConfig<T = ConfigValues>(
  ctx: HostConfigContextLike,
  template: ConfigTemplate,
  opts: RegisterPluginConfigOptions = {},
): Promise<ConfigHandle<T>> {
  const scope = ownedScope(ctx);
  const profileDir = detectProfileDir(ctx, {
    profileDir: opts.profileDir,
    moduleUrl: opts.moduleUrl,
  });
  const store = new ConfigStore(profileDir);
  scope.add(() => store.dispose());

  const handle = await store.register<T>(ctx, template);
  if (opts.mountWeb !== false) {
    const prefix = opts.prefix ?? defaultConfigRoutePrefix(template.id);
    attachWebBridge(ctx, store, prefix, scope);
  }
  return handle;
}

export interface RegisterPluginConfigsOptions extends RegisterPluginConfigOptions {
  /** Required HTTP/SSE prefix shared across all registered config templates. */
  prefix: string;
}

/**
 * Register multiple configuration templates sharing one `ConfigStore` and HTTP/SSE bridge.
 */
export async function registerPluginConfigs(
  ctx: HostConfigContextLike,
  templates: readonly ConfigTemplate[],
  opts: RegisterPluginConfigsOptions,
): Promise<Map<string, ConfigHandle<ConfigValues>>> {
  const scope = ownedScope(ctx);
  const profileDir = detectProfileDir(ctx, {
    profileDir: opts.profileDir,
    moduleUrl: opts.moduleUrl,
  });
  const store = new ConfigStore(profileDir);
  scope.add(() => store.dispose());

  const handles = new Map<string, ConfigHandle<ConfigValues>>();
  for (const template of templates) {
    handles.set(template.id, await store.register(ctx, template));
  }
  if (opts.mountWeb !== false) {
    attachWebBridge(ctx, store, opts.prefix, scope);
  }
  return handles;
}
