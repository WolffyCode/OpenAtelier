import type { Context } from 'cordis';
import type { RemoteHub } from '../remote/remote-hub.ts';

// 只有这个子路径（`@openatelier/host-core/test-services`）打得上的记号：正式入口、开发入口不 import 它，就建不出能交给
// createHost 的测试服务（需求 0242，主对话定「类型上让正式入口传不进来」）
const TEST_ONLY = Symbol('openatelier.test-only-services');

/** host 交给测试入口服务的内核服务表：只能 `provide`。 */
export type KernelServiceTable = Pick<RemoteHub, 'provide'>;

/** 测试入口交的一组服务：一个 cordis 插件，`apply` 在内核的服务表上提供（按内核算，不经门面槽）。 */
export interface TestServices {
  readonly name: string;
  readonly inject: readonly string[];
  apply(ctx: Context, kernel: KernelServiceTable): void;
  readonly [TEST_ONLY]: true;
}

/**
 * 把一个 cordis 插件标成测试入口直接挂在 host 上的服务（host 契约测试的示例服务、端到端的假对话）：它们测的是协议和页面，
 * 不是插件机制，又要用 `example`、`agents` 这类不归任何插件的名字，所以按核心算、不经插件仓。只给测试入口用。
 */
export function testOnlyServices(services: Omit<TestServices, typeof TEST_ONLY>): TestServices {
  return { ...services, [TEST_ONLY]: true };
}
