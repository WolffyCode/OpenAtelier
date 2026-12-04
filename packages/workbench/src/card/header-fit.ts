// 标题栏放不下全部按钮时哪些收进「⋯」（需求 0003）：「联动」「关闭」总在，别的按常用程度依次收起来，
// 标题（或页签条）至少留一块地方。按钮尺寸跟 @openatelier/ui 的 IconButton、card.module.css 的 .header 一致

/** 标题栏上可以收进「⋯」的按钮，按常用程度从高到低排：放不下时从最后一个开始收。 */
export const OPTIONAL_HEADER_BUTTONS = ['maximize', 'newTab', 'pin', 'float'] as const;

/** 可以收进「⋯」的按钮。 */
export type OptionalHeaderButton = (typeof OPTIONAL_HEADER_BUTTONS)[number];

const BUTTON_PX = 24;
const GAP_PX = 4;
const STEP_PX = BUTTON_PX + GAP_PX;
// 左右内边距、页签条和按钮之间的空白
const PADDING_PX = 12;
const SPACER_PX = 8;
// 标题或页签条至少留这么宽：图标加几个字，或者一个半页签（多出来的页签条自己能横着滚）
const TITLE_RESERVE_PX = 96;
// 「联动」和「关闭」
const FIXED_BUTTON_COUNT = 2;

/** 标题栏这么宽时，哪些可选按钮直接摆出来、哪些收进「⋯」。 */
export function fitHeaderButtons(headerWidth: number): {
  readonly shown: readonly OptionalHeaderButton[];
  readonly folded: readonly OptionalHeaderButton[];
} {
  const room =
    headerWidth - PADDING_PX - SPACER_PX - TITLE_RESERVE_PX - FIXED_BUTTON_COUNT * STEP_PX;
  const canFitAll = room >= OPTIONAL_HEADER_BUTTONS.length * STEP_PX;
  if (canFitAll) {
    return { shown: OPTIONAL_HEADER_BUTTONS, folded: [] };
  }
  // 收起来就要多一个「⋯」
  const count = Math.max(0, Math.floor((room - STEP_PX) / STEP_PX));
  return {
    shown: OPTIONAL_HEADER_BUTTONS.slice(0, count),
    folded: OPTIONAL_HEADER_BUTTONS.slice(count),
  };
}
