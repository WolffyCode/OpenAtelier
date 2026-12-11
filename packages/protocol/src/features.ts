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
