# @dsh-plugin/dsh-config-api

Standalone, zero-runtime-dependency declarative configuration module for DeepSeek Harness (`0.3.0+`) plugins.

Replaces the legacy `dsh-loader` `config-api` without requiring a separate runtime plugin, `webServer` hard dependency, or global monkey-patching.

## Exports

- `@dsh-plugin/dsh-config-api` — schema types, `defineConfig`, validators, `ConfigError`, `ResourceScope`, `defaultConfigRoutePrefix`
- `@dsh-plugin/dsh-config-api/host` — `registerPluginConfig`, `registerPluginConfigs`, `ConfigStore`, `installConfigBridge`, `mountProtectedConfigBridge`, `detectProfileDir`
- `@dsh-plugin/dsh-config-api/client` — `mountPluginConfig`, `createConfigClientPlugin`, `ConfigPage`, `ConfigCard`, `OperationPanel`, `ModelSelect`, `createConfigClient`, `createConfigDialogs`, `createConfigModelSource`

## Quick Usage

### Host (`src/index.ts`)

```ts
import { defineConfig, registerPluginConfig } from '@dsh-plugin/dsh-config-api/host';

export const name = '@dsh-plugin/my-plugin';
export const inject = ['tools'] as const;

export async function apply(ctx: any) {
  const handle = await registerPluginConfig(
    ctx,
    defineConfig({
      id: 'my-plugin',
      packageName: name,
      title: 'My Plugin',
      fields: [
        { type: 'boolean', key: 'enabled', label: 'Enabled', default: true },
        { type: 'password', key: 'apiKey', label: 'API Key', default: '' },
      ],
    }),
  );

  const { enabled } = handle.get().value;
}
```

Disk persistence works immediately even in CLI/headless profiles without `webServer`. When `webServer` is present, the protected HTTP/SSE bridge automatically mounts on `/api/dsh-config/<id>`.

### Client (`src/client.tsx`)

```tsx
import { createConfigClientPlugin } from '@dsh-plugin/dsh-config-api/client';

export const { name, inject, apply } = createConfigClientPlugin({
  id: 'my-plugin',
  packageName: '@dsh-plugin/my-plugin',
});
```

Startup performs zero `fetch` or `EventSource` calls; config fetching and SSE subscription start lazily only when the user opens the plugin's config page and tear down immediately on unmount.
