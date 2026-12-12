import type { Welcome } from './frames.ts';

/** 一项协议能力：从协议几起有、干什么。 */
export interface ProtocolFeature {
  readonly since: number;
  readonly describe: string;
}

/**
 * 两端能力的唯一一张表（需求 0238）：`hello`、`welcome` 的 `features` 只从这里取名字，查对方有没有某项只用 `hasFeature`
 * （K15 落），每个功能只在一处查，没有就提示更新那一边，不写降级路径。协议 2 的基线里有的东西都不算，所以第二版是空表。
 */
export const PROTOCOL_FEATURES = {} as const satisfies Readonly<Record<string, ProtocolFeature>>;

/** 能力表里所有能力的名字。两端都实现了表里的每一项，`hello`、`welcome` 的 `features` 就报它。 */
export const PROTOCOL_FEATURE_NAMES: readonly string[] = Object.keys(PROTOCOL_FEATURES);

/** 一项协议能力的名字：只能是 {@link PROTOCOL_FEATURES} 里有的。 */
export type ProtocolFeatureName = keyof typeof PROTOCOL_FEATURES;

/** 对方的 `welcome` 报没报这项能力（需求 0245）。每个功能只在一处调它，没有就提示更新那一边。 */
export function hasFeature(welcome: Pick<Welcome, 'features'>, name: ProtocolFeatureName): boolean {
  return welcome.features.includes(name);
}
