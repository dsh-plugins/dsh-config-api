import { ConfigError } from '../schema.js';

/** 模型适配器声明的推理等级，ID 保持原样传给宿主。 */
export interface ConfigReasoningEffort {
  id: string;
  name: string;
  description?: string;
}

/** 模型目录中的单个模型及其推理能力。 */
export interface ConfigModelOption {
  id: string;
  name: string;
  description?: string;
  reasoning?: {
    efforts: readonly ConfigReasoningEffort[];
    defaultEffort?: string;
  };
}

/** 同一提供商的模型分组。 */
export interface ConfigModelGroup {
  id: string;
  name: string;
  models: readonly ConfigModelOption[];
}

/** 当前宿主成功加载的模型，以及互不影响的提供商错误。 */
export interface ConfigModelList {
  groups: readonly ConfigModelGroup[];
  failures: readonly { id: string; name: string; message: string }[];
}

/** 读取模型目录；取消后消费者必须丢弃迟到结果。 */
export type ConfigModelSource = (signal: AbortSignal) => Promise<ConfigModelList>;

export interface RemoteModelsLike {
  catalog(): Promise<
    | { ok: true; value: ConfigModelList }
    | { ok: false; error: { code: string; message: string } }
  >;
}

interface ModelConnection {
  api?: {
    llm?: {
      models(input: object): Promise<{
        result:
          | { ok: true; value: ConfigModelList }
          | { ok: false; error: { code: string; message: string } };
      }>;
    };
  };
}

export interface ModelSourceContextLike {
  get?(name: string): unknown;
  inject?(names: string[], callback: (scope: ModelSourceContextLike) => unknown): unknown;
  effect?(fn: () => (() => void) | void): unknown;
}

function validateModelList(value: ConfigModelList | undefined): ConfigModelList {
  if (
    !value ||
    !Array.isArray(value.groups) ||
    !Array.isArray(value.failures) ||
    value.groups.some(
      (group) =>
        !group ||
        typeof group.id !== 'string' ||
        !group.id.trim() ||
        typeof group.name !== 'string' ||
        !Array.isArray(group.models) ||
        group.models.some(
          (model: ConfigModelOption) =>
            !model ||
            typeof model.id !== 'string' ||
            !model.id.trim() ||
            typeof model.name !== 'string' ||
            (model.reasoning !== undefined &&
              (!model.reasoning ||
                !Array.isArray(model.reasoning.efforts) ||
                model.reasoning.efforts.some(
                  (effort: ConfigReasoningEffort) =>
                    !effort ||
                    typeof effort.id !== 'string' ||
                    !effort.id.trim() ||
                    typeof effort.name !== 'string',
                ) ||
                (model.reasoning.defaultEffort !== undefined &&
                  typeof model.reasoning.defaultEffort !== 'string'))),
        ),
    ) ||
    value.failures.some(
      (failure) =>
        !failure ||
        typeof failure.id !== 'string' ||
        typeof failure.name !== 'string' ||
        typeof failure.message !== 'string',
    )
  ) {
    throw new ConfigError('invalid-result', '模型目录格式无效，请检查宿主版本');
  }
  return value;
}

function readRemoteModels(source: ModelSourceContextLike | undefined): RemoteModelsLike | undefined {
  const direct = source?.get?.('remote.models') as RemoteModelsLike | undefined;
  if (direct) return direct;
  const remote = source?.get?.('remote') as { models?: RemoteModelsLike } | undefined;
  return remote?.models;
}

/** 通过 DSH `remote.models.catalog`（或旧版 `connection.api.llm.models`）读取模型目录，随 Cordis 注入和卸载更新。 */
export function createConfigModelSource(ctx: ModelSourceContextLike): ConfigModelSource {
  let remoteModels: RemoteModelsLike | undefined;
  let remoteGeneration = 0;
  let connection: ModelConnection | undefined;
  let connectionGeneration = 0;

  const mountRemoteModels = (scope: ModelSourceContextLike) => {
    const current = readRemoteModels(scope);
    const mounted = ++remoteGeneration;
    remoteModels = current;
    scope.effect?.(() => () => {
      if (remoteGeneration === mounted) {
        remoteModels = undefined;
        remoteGeneration++;
      }
    });
  };

  const mountConnection = (scope: ModelSourceContextLike) => {
    const current = scope.get?.('connection') as ModelConnection | undefined;
    const mounted = ++connectionGeneration;
    connection = current;
    scope.effect?.(() => () => {
      if (connectionGeneration === mounted) {
        connection = undefined;
        connectionGeneration++;
      }
    });
  };

  if (ctx.inject) {
    ctx.inject(['remote.models'], mountRemoteModels);
    ctx.inject(['connection'], mountConnection);
  } else {
    mountRemoteModels(ctx);
    mountConnection(ctx);
  }

  return async (signal) => {
    signal.throwIfAborted();
    const activeRemote = remoteModels ?? readRemoteModels(ctx);
    if (typeof activeRemote?.catalog === 'function') {
      const started = remoteGeneration;
      const response = await activeRemote.catalog();
      signal.throwIfAborted();
      if (remoteGeneration !== started) {
        throw new ConfigError('unavailable', '模型连接已变化，请刷新模型列表');
      }
      if (!response.ok) {
        throw new ConfigError(response.error.code, response.error.message);
      }
      return validateModelList(response.value);
    }

    const llm = connection?.api?.llm;
    if (!llm) {
      throw new ConfigError('unavailable', '模型目录尚未连接，请稍后重试');
    }
    const started = connectionGeneration;
    const response = await llm.models({});
    signal.throwIfAborted();
    if (connectionGeneration !== started) {
      throw new ConfigError('unavailable', '模型连接已变化，请刷新模型列表');
    }
    if (!response.result.ok) {
      throw new ConfigError(response.result.error.code, response.result.error.message);
    }
    return validateModelList(response.result.value);
  };
}
