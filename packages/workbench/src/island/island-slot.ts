import { createContext } from 'react';

/**
 * 浮岛里留给当前画布的那一段（需求 0195）：卡数、缩放比例、n 张叠着，以后的找卡片、缩放菜单、小地图开关也放这里。
 * 浮岛画在工作台上，切画布、开设置都不换；这一段的内容由画布视图经 portal 画进来，拿得到这张画布的镜头和模型。
 * 没有浮岛（只渲染画布的单测）时是 `null`，画布视图就不画这一段。
 */
export const IslandSlotContext = createContext<HTMLElement | null>(null);
