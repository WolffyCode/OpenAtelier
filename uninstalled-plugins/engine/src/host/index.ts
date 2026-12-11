/**
 * 内部引擎插件的后台半（需求 0107 起按清单装）：起内部引擎，在 `ctx.remote` 上提供 `workspaces`、`agents` 两个服务
 * （出厂清单写明它能提供这两个短名）。引擎在后台起，没起好之前两个服务标「启动中」，host 照常监听；插件停的时候停掉
 * 引擎。引擎的数据放在 `ctx.self.dataDir`，不带目录新建的对话放在 `ctx.app.paths.privateWorkspaces` 下，模型提供方的
 * 密钥从 `ctx.app.paths.secrets` 读。
 */
import { join } from 'node:path';
import {
  agentsContract,
  modelProvidersOf,
  modelsConfig,
  workspacesContract,
} from '@openatelier/sdk';
import type { Context } from '@openatelier/sdk';
import { agentsImplementation, workspacesImplementation } from './agents/services.ts';
import { ServiceLifecycle } from './agents/service-lifecycle.ts';
import { UNREAD_MARKS_FILE, UnreadMarks } from './agents/unread-marks.ts';
import { readModelSecrets, toEngineProviders } from './config/custom-providers.ts';
import { ENABLED_PROVIDERS } from './config/engine-config.ts';
import { engineUploadsOf } from './config/engine-home.ts';
import { EngineGateway } from './client/engine-gateway.ts';
import { EngineRuntime } from './runtime/engine-runtime.ts';
import { engineStateLogOf } from './runtime/engine-state-log.ts';

/** 要等这几个服务就绪才起。 */
export const inject = ['remote', 'config', 'self', 'app'];

/**
 * 起引擎前取一次自己配的模型提供方：`models` 配置加上密钥文件，翻成引擎的自定义提供方。
 * 跳过的只把 id 和原因写进日志，环境变量的值（可能是密钥）不进日志。
 */
async function loadCustomProviders(ctx: Context, logger: ReturnType<Context['logger']>) {
  const { providers, skipped } = modelProvidersOf(ctx.config.get(modelsConfig));
  const { secrets, problem } = await readModelSecrets(ctx.app.paths.secrets);
  if (problem !== undefined) {
    logger.warn('模型提供方的密钥没读到：%s', problem);
  }
  const custom = toEngineProviders({ providers, secrets, enabledClis: ENABLED_PROVIDERS });
  for (const { id, reason } of [...skipped, ...custom.skipped]) {
    logger.warn('跳过模型提供方 %s：%s', id, reason);
  }
  return custom.providers;
}

/** 起引擎、提供两个服务；插件停的时候先撤服务再停引擎。 */
export function apply(ctx: Context): void {
  const logger = ctx.logger(ctx.self.id);
  const log = (message: string, details: Record<string, unknown>) => logger.warn(message, details);
  const engineHome = ctx.self.dataDir;
  const runtime = new EngineRuntime({
    engineHome,
    customProviders: () => loadCustomProviders(ctx, logger),
  });
  const lifecycle = new ServiceLifecycle({
    services: [
      ctx.remote.provide(
        agentsContract,
        agentsImplementation({ session: () => lifecycle.session() }),
      ),
      ctx.remote.provide(
        workspacesContract,
        workspacesImplementation({ session: () => lifecycle.session() }),
      ),
    ],
    connect: () => new EngineGateway(runtime.client),
    log,
    privateRoot: ctx.app.paths.privateWorkspaces,
    uploadsRoot: engineUploadsOf(engineHome),
    unreadMarks: UnreadMarks.load(join(engineHome, UNREAD_MARKS_FILE), log),
    cliOf: (providerId) =>
      modelProvidersOf(ctx.config.get(modelsConfig)).providers[providerId]?.cli,
  });
  let previousState = runtime.state;
  const unsubscribe = runtime.subscribe((state) => {
    const line = engineStateLogOf(previousState, state);
    if (line !== undefined) {
      logger[line.level](line.message);
    }
    previousState = state;
    lifecycle.update(state);
  });
  // 起不来（版本对不上）由上面的状态日志记成错误；第一次连上之前就被停了是正常收尾。这里只留个调试记录
  runtime
    .start()
    .catch((error: unknown) => logger.debug('内部引擎第一次启动没成：%s', String(error)));
  ctx.effect(
    () => async () => {
      unsubscribe();
      await lifecycle.close();
      await runtime.stop();
    },
    ctx.self.id,
  );
}
