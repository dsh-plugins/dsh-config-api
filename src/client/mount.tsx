import * as React from 'react';
import { defaultConfigRoutePrefix, type ConfigValue } from '../schema.js';
import { ownedScope, type ResourceOwner } from '../lifecycle.js';
import { createConfigClient, type ConfigClient } from './api-client.js';
import {
  createConfigDialogs,
  type ConfigDialogOptions,
  type ConfigDialogsAPI,
  type ConfigPanelOptions,
} from './dialogs.js';
import { createConfigModelSource, type ModelSourceContextLike } from './model-source.js';
import { ConfigPage } from './form.js';

export interface ClientSlotsLike {
  inject(slotName: string, callback: () => (() => void) | void): () => void;
  register(options: Record<string, unknown>, component: unknown): () => void;
}

export interface ClientConfigContextLike extends ResourceOwner, ModelSourceContextLike {
  slots?: ClientSlotsLike;
  get?(name: string): unknown;
}

export interface MountPluginConfigOptions {
  /** Primary config template id (used to derive default route prefix and filter cards). */
  id?: string;
  /** Optional explicit list of config template ids to display on this page. */
  ids?: string[];
  /** npm package name of the plugin owning the config slot. */
  packageName: string;
  /** Optional cordis patch row id; mounts into `plugins.row.config` instead of `plugins.bundle.config`. */
  rowId?: string;
  /** Override HTTP/SSE bridge prefix; defaults to `/api/dsh-config/<id || slug>`. */
  prefix?: string;
  /** Slot sort order (default: 40). */
  order?: number;
  /** Slot label getter (default: `() => '插件配置'`). */
  label?: () => string;
  /** Optional custom field dialog editors bound to this plugin's config page. */
  dialogs?: Array<Omit<ConfigDialogOptions<any>, 'configId'> & { configId?: string }>;
  /** Optional custom management panels bound to this plugin's config page. */
  panels?: Array<Omit<ConfigPanelOptions, 'configId'> & { configId?: string }>;
}

export interface MountedPluginConfig {
  client: ConfigClient;
  dialogs: ConfigDialogsAPI;
  dispose(): void;
}

function deriveSlug(packageName: string): string {
  const withoutScope = packageName.includes('/')
    ? packageName.slice(packageName.indexOf('/') + 1)
    : packageName;
  return withoutScope || packageName;
}

/**
 * Synchronously register a plugin's config page into DSH's native
 * `plugins.bundle.config` or `plugins.row.config` slot.
 *
 * Performs ZERO network calls and opens ZERO SSE streams during startup; data
 * fetching and SSE subscription happen lazily only while `<ConfigPage>` is mounted.
 */
export function mountPluginConfig(
  ctx: ClientConfigContextLike,
  options: MountPluginConfigOptions,
): MountedPluginConfig {
  const scope = ownedScope(ctx);
  const routeKey = options.id ?? deriveSlug(options.packageName);
  const prefix = options.prefix ?? defaultConfigRoutePrefix(routeKey);

  const fetchImpl: (url: string, init?: any) => Promise<any> =
    typeof window !== 'undefined' && typeof window.fetch === 'function'
      ? window.fetch.bind(window)
      : globalThis.fetch.bind(globalThis);
  const createEvents =
    typeof EventSource !== 'undefined' ? (url: string) => new EventSource(url) : undefined;

  const client = createConfigClient(fetchImpl, createEvents, prefix);
  scope.add(() => client.dispose());

  const loadModels = createConfigModelSource(ctx);
  const dialogs = createConfigDialogs(client);
  scope.add(() => dialogs.dispose());

  for (const dialog of options.dialogs ?? []) {
    const configId = dialog.configId ?? options.id;
    if (!configId) {
      throw new Error('[dsh-config-api] dialog registration requires configId or options.id');
    }
    dialogs.registerDialog<ConfigValue>(ctx, { ...dialog, configId });
  }
  for (const panel of options.panels ?? []) {
    const configId = panel.configId ?? options.id;
    if (!configId) {
      throw new Error('[dsh-config-api] panel registration requires configId or options.id');
    }
    dialogs.registerPanel(ctx, { ...panel, configId });
  }

  const slots = (ctx.slots ?? ctx.get?.('slots')) as ClientSlotsLike | undefined;
  if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
    const slotName = options.rowId ? 'plugins.row.config' : 'plugins.bundle.config';
    const slotKey = options.rowId ? `${options.packageName}#${options.rowId}` : options.packageName;
    const ids = options.ids ?? (options.id ? [options.id] : undefined);
    const groupKey = ids ? undefined : slotKey;
    const label = options.label ?? (() => '插件配置');

    const offSlot = slots.inject(slotName, () =>
      slots.register(
        {
          name: slotName,
          id: `dsh-config:${routeKey}`,
          key: slotKey,
          label,
          order: options.order ?? 40,
          inject: () => ({}),
        },
        (props?: { view?: string }) => {
          if (props?.view === 'summary') return null;
          return (
            <ConfigPage
              client={client}
              ids={ids}
              groupKey={groupKey}
              dialogs={dialogs}
              loadModels={loadModels}
              layout="plugins"
            />
          );
        },
      ),
    );
    if (typeof offSlot === 'function') scope.add(offSlot);
  }

  return {
    client,
    dialogs,
    dispose: scope.dispose,
  };
}

/** Convenience factory returning a standalone Cordis client plugin entry. */
export function createConfigClientPlugin(options: MountPluginConfigOptions) {
  return {
    name: options.packageName,
    inject: ['slots'] as const,
    apply(ctx: ClientConfigContextLike): void {
      mountPluginConfig(ctx, options);
    },
  };
}
