import { pluginIdOfService, type PluginId } from '@openatelier/protocol';

/** 插件提供了不归它的服务名。插件服务按它记诊断 `service-not-owned`。 */
export class ServiceNotOwnedError extends Error {
  readonly service: string;

  constructor(service: string, message: string) {
    super(message);
    this.name = 'ServiceNotOwnedError';
    this.service = service;
  }
}

/**
 * 插件能不能提供这个名字的服务（设计第 5.2 节）：只能提供自己名下的 `<插件 id>/<名字>`。核心自己（`providerId` 是
 * undefined）什么都能提供。清单 schema 只管写进清单的；后台部分运行时经 `ctx.remote.provide` 交的服务名在这里拦，
 * 直到 K6 换成按产物清单登记的 `ctx.services.provide`（0238「旧东西由谁删」表）。
 * @throws {@link ServiceNotOwnedError} 不能时
 */
export function assertCanProvide(providerId: PluginId | undefined, service: string): void {
  if (providerId === undefined) {
    return;
  }
  if (pluginIdOfService(service) !== providerId) {
    throw new ServiceNotOwnedError(
      service,
      `插件 ${providerId} 只能提供自己名下的服务（${providerId}/<名字>），不能提供 ${service}`,
    );
  }
}
