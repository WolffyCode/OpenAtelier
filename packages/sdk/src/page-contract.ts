import type { KernelContractRules, ServiceStatus } from '@openatelier/protocol';

/**
 * 页面侧服务的契约（需求 0264）：规则（名字、版本、谁能用、每个方法的风险）配上接口类型。页面侧服务跟使用方同一页、
 * 同一线程，渲染里要同步读，参数里带回调和元素，所以不写 zod、调用不回 Promise，入参由提供方自己核。`Api` 只在类型上有。
 */
export interface PageContract<Api extends object> extends KernelContractRules {
  readonly side: 'page';
  /** 只在类型上：这份契约的接口。 */
  readonly api?: Api;
}

/**
 * 用页面侧服务拿到的门面（需求 0264）：就是那个接口本身，每次调用先核调用方的种类在不在 `allow` 里、提供方还在不在，
 * 种类不对抛 `PERMISSION_DENIED`，提供方不在抛 `UNAVAILABLE`；外加 `status()`、`onStatus()`。
 */
export type PageFacade<Api extends object> = Api & {
  status(): ServiceStatus;
  /** 状态变了就调；回取消的函数。 */
  onStatus(listener: (status: ServiceStatus) => void): () => void;
};

// 门面自己的两个成员：接口里再有同名的方法就分不清调的是谁
const FACADE_MEMBERS = ['status', 'onStatus'] as const;

/** 规则里每个方法都要有：`Api` 的每个方法都写了风险。 */
type RulesFor<Api extends object> = KernelContractRules & {
  readonly side: 'page';
  readonly methods: Readonly<Record<keyof Api & string, KernelContractRules['methods'][string]>>;
};

/**
 * 给页面侧的规则配上接口类型。
 * @throws 规则里有叫 `status`、`onStatus` 的方法时：门面上这两个名字留给状态
 */
export function pageContractOf<Api extends object>(rules: RulesFor<Api>): PageContract<Api> {
  const clash = FACADE_MEMBERS.find((member) => Object.hasOwn(rules.methods, member));
  if (clash !== undefined) {
    throw new Error(`页面侧服务 ${rules.name} 不能有叫 ${clash} 的方法：门面上这个名字留给状态`);
  }
  return rules;
}
