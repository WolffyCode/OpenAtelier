// 标题栏放不下全部按钮时哪些收进「⋯」（需求 0003）：「联动」「关闭」总在，别的按常用程度依次收起来。
// 只有一个页签时给标题留一块地方；几个页签时页签条先拿到它要的宽度（最多标题栏的 60%，card.module.css），
// 按它实际占的宽度算（需求 0080）。按钮尺寸跟 @openatelier/ui 的 IconButton、card.module.css 的 .header 一致

/** 标题栏上可以收进「⋯」的按钮，按常用程度从高到低排：放不下时从最后一个开始收。 */
const OPTIONAL_HEADER_BUTTONS = ['maximize', 'newTab', 'pin', 'float'] as const;

/** 可以收进「⋯」的按钮。 */
export type OptionalHeaderButton = (typeof OPTIONAL_HEADER_BUTTONS)[number];

const BUTTON_PX = 24;
const GAP_PX = 4;
const STEP_PX = BUTTON_PX + GAP_PX;
// 左右内边距、页签条和按钮之间的空白
const PADDING_PX = 12;
const SPACER_PX = 8;
// 只有一个页签时标题至少留这么宽：图标加几个字
const TITLE_RESERVE_PX = 96;
// 「联动」和「关闭」
const FIXED_BUTTON_COUNT = 2;

/**
 * 标题栏这么宽时，哪些可选按钮直接摆出来、哪些收进「⋯」。`stripWidth` 是页签条此刻占的宽度；只有一个页签时不给，按留给标题的那一块算。
 */
export function fitHeaderButtons(
  headerWidth: number,
  stripWidth: number = TITLE_RESERVE_PX,
): {
  readonly shown: readonly OptionalHeaderButton[];
  readonly folded: readonly OptionalHeaderButton[];
} {
  const room = headerWidth - PADDING_PX - SPACER_PX - stripWidth - FIXED_BUTTON_COUNT * STEP_PX;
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
