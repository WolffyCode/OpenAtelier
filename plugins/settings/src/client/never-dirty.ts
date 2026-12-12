/** 设置里的卡都不会「没保存」：改了马上写进配置，关页签不用问（需求 0048）。 */
export const isNeverDirty = (): boolean => false;
