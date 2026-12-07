import {
  agentsContract,
  modelProvidersOf,
  modelsConfig,
  workspacesContract,
  type Context,
} from '@openatelier/sdk';
import { agentsImplementation, workspacesImplementation } from './agents/services.ts';
import { privateRootOf } from './agents/private-directories.ts';
import { ServiceLifecycle } from './agents/service-lifecycle.ts';
import { readModelSecrets, toEngineProviders } from './config/custom-providers.ts';
import { ENABLED_PROVIDERS } from './config/engine-config.ts';
import { engineUploadsOf } from './config/engine-home.ts';
import { EngineGateway } from './client/engine-gateway.ts';
import { EngineRuntime } from './runtime/engine-runtime.ts';

/** 内部引擎插件后台半的选项。 */
export interface EnginePluginOptions {
  /** OpenAtelier 的数据目录；引擎的数据放在它下面。 */
  readonly openatelierHome: string;
  /** 引擎进程从哪份环境变量起算；默认是 host 自己的。 */
  readonly baseEnvironment?: NodeJS.ProcessEnv | undefined;
}

/** 插件后台半：一个 cordis 插件，声明要 `ctx.remote`。 */
export interface EnginePlugin {
  readonly name: string;
  readonly inject: readonly string[];
  apply(ctx: Context): void;
}

const PLUGIN_NAME = 'openatelier.engine';

/**
 * 起引擎前取一次自己配的模型提供方：`models` 配置加上密钥文件，翻成引擎的自定义提供方。
 * 跳过的只把 id 和原因写进日志，环境变量的值（可能是密钥）不进日志。
 */
async function loadCustomProviders(
  ctx: Context,
  openatelierHome: string,
  logger: ReturnType<Context['logger']>,
) {
  const { providers, skipped } = modelProvidersOf(ctx.config.get(modelsConfig));
  const { secrets, problem } = await readModelSecrets(openatelierHome);
  if (problem !== undefined) {
    logger.warn('模型提供方的密钥没读到：%s', problem);
  }
  const custom = toEngineProviders({ providers, secrets, enabledClis: ENABLED_PROVIDERS });
  for (const { id, reason } of [...skipped, ...custom.skipped]) {
    logger.warn('跳过模型提供方 %s：%s', id, reason);
  }
  return custom.providers;
}

/**
 * 内部引擎插件的后台半：起内部引擎，在 `ctx.remote` 上提供 `workspaces`、`agents` 两个服务；不带目录新建的对话
 * 放在 `$OPENATELIER_HOME/private/` 下。
 * 引擎在后台起，没起好之前两个服务标「启动中」，host 照常监听；插件停的时候停掉引擎。
 */
export function createEnginePlugin(options: EnginePluginOptions): EnginePlugin {
  return {
    name: PLUGIN_NAME,
    inject: ['remote', 'config'],
    apply(ctx: Context) {
      const logger = ctx.logger(PLUGIN_NAME);
      const log = (message: string, details: Record<string, unknown>) =>
        logger.warn(message, details);
      const runtime = new EngineRuntime({
        openatelierHome: options.openatelierHome,
        ...(options.baseEnvironment === undefined
          ? {}
          : { baseEnvironment: options.baseEnvironment }),
        customProviders: () => loadCustomProviders(ctx, options.openatelierHome, logger),
      });
      const lifecycle = new ServiceLifecycle({
        services: [
          ctx.remote.provide(
            agentsContract,
            agentsImplementation({ current: () => lifecycle.current() }),
          ),
          ctx.remote.provide(
            workspacesContract,
            workspacesImplementation({ current: () => lifecycle.current() }),
          ),
        ],
        connect: () => new EngineGateway(runtime.client),
        log,
        privateRoot: privateRootOf(options.openatelierHome),
        uploadsRoot: engineUploadsOf(options.openatelierHome),
        cliOf: (providerId) =>
          modelProvidersOf(ctx.config.get(modelsConfig)).providers[providerId]?.cli,
      });
      const unsubscribe = runtime.subscribe((state) => lifecycle.update(state));
      runtime.start().catch((error: unknown) => logger.error('内部引擎没起来', String(error)));
      ctx.effect(
        () => async () => {
          unsubscribe();
          await lifecycle.close();
          await runtime.stop();
        },
        'openatelier.engine',
      );
    },
  };
}
