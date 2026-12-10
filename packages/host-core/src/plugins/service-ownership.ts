import {
  appUpdateContract,
  configContract,
  fsContract,
  hostContract,
  pluginIdOfService,
  pluginsContract,
  stateContract,
} from '@openatelier/protocol';
import type { BundledPlugin } from '@openatelier/sdk';

/** 提供服务的是哪个插件：它的 id 和出厂清单里的那一项（第三方没有）。 */
export interface ServiceProvider {
  readonly id: string;
  readonly bundled: BundledPlugin | undefined;
}

// 只有核心能提供的服务：出厂插件在 provides 里写了也不行
const CORE_ONLY_SERVICES: ReadonlySet<string> = new Set(
  [hostContract, fsContract, configContract, pluginsContract, stateContract, appUpdateContract].map(
    (contract) => contract.name,
  ),
);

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
 * 插件能不能提供这个名字的服务（插件机制设计第 9.4 节）：插件自己的服务写成 `<插件 id>/<名字>`，只有那个插件能提供；
 * `host`、`fs`、`config`、`plugins`、`state`、`appUpdate` 只有核心能提供；别的短名只有出厂清单 `provides` 里写了它的出厂插件能提供。
 * 核心自己（`provider` 是 undefined）什么都能提供。
 * @throws {@link ServiceNotOwnedError} 不能时
 */
export function assertCanProvide(provider: ServiceProvider | undefined, service: string): void {
  if (provider === undefined) {
    return;
  }
  const owner = pluginIdOfService(service);
  if (owner === provider.id) {
    return;
  }
  if (owner !== undefined) {
    throw new ServiceNotOwnedError(
      service,
      `插件 ${provider.id} 不能提供 ${owner} 的服务 ${service}`,
    );
  }
  if (CORE_ONLY_SERVICES.has(service)) {
    throw new ServiceNotOwnedError(
      service,
      `服务 ${service} 只有核心能提供，插件 ${provider.id} 不能`,
    );
  }
  const isGranted = provider.bundled?.provides?.includes(service) === true;
  if (!isGranted) {
    throw new ServiceNotOwnedError(
      service,
      `插件 ${provider.id} 的服务要写成 ${provider.id}/<名字>；短名 ${service} 只有出厂清单里写明的插件能提供`,
    );
  }
}
