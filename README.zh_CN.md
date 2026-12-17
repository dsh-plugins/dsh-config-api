# `@dsh-plugin/dsh-config-api`

面向 DeepSeek Harness（`0.3.0+`）插件的独立声明式配置模块，零强制运行时依赖，可直接作为普通 npm 包引入打包，不再依赖已弃用的 `dsh-loader`。

## 导出入口

- `@dsh-plugin/dsh-config-api`：配置模板类型、`defineConfig`、校验与错误类型、`ResourceScope`、`defaultConfigRoutePrefix`
- `@dsh-plugin/dsh-config-api/host`：`registerPluginConfig`、`registerPluginConfigs`、`ConfigStore`、`installConfigBridge`、`mountProtectedConfigBridge`、`detectProfileDir`
- `@dsh-plugin/dsh-config-api/client`：`mountPluginConfig`、`createConfigClientPlugin`、`ConfigPage`、`ConfigCard`、`OperationPanel`、`ModelSelect`、`createConfigClient`、`createConfigDialogs`、`createConfigModelSource`

## 用法示例

### 宿主端（`src/index.ts`）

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
      title: '示例插件配置',
      fields: [
        { type: 'boolean', key: 'enabled', label: '启用插件', default: true },
        { type: 'password', key: 'apiKey', label: '密钥', default: '' },
      ],
    }),
  );

  const current = handle.get().value;
}
```

磁盘读写在纯 CLI / 无 `webServer` 的配置档下也可直接生效；当宿主存在 `webServer` 时，会自动按需挂载带属主鉴权的 `/api/dsh-config/<id>` HTTP/SSE 接口。

### 客户端（`src/client.tsx`）

```tsx
import { createConfigClientPlugin } from '@dsh-plugin/dsh-config-api/client';

export const { name, inject, apply } = createConfigClientPlugin({
  id: 'my-plugin',
  packageName: '@dsh-plugin/my-plugin',
});
```

启动阶段零 `fetch`、零常驻 SSE 连接；仅当用户打开插件详情配置页时懒加载配置并建立按需订阅，离开页面立即关闭连接。
