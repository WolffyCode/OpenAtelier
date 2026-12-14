// 「外观 › 字体」往下一层挑字体时列的候选（需求 0104、0287）：只列 Mac、Windows 系统自带的常见几款，要别的直接写。
// 网页里查不准本机装了哪些字体，所以不判断「有没有」，只写它通常在哪儿有
import type { FontNameItem } from '../models/appearance.ts';

/** 一个候选通常在哪儿有，对应字典里的一句话。 */
export type FontPlace = 'mac' | 'windows' | 'windows11' | 'both';

/** 一个候选：存进配置的字体名、下拉里写的名字（带中文名的写上）、通常在哪儿有。 */
export interface FontCandidate {
  readonly value: string;
  readonly label: string;
  readonly place: FontPlace;
}

/** 界面字体的候选。 */
const UI_FONT_CANDIDATES: readonly FontCandidate[] = [
  { value: 'PingFang SC', label: 'PingFang SC 苹方', place: 'mac' },
  { value: 'Hiragino Sans GB', label: 'Hiragino Sans GB 冬青黑体', place: 'mac' },
  { value: 'Helvetica Neue', label: 'Helvetica Neue', place: 'mac' },
  { value: 'Microsoft YaHei UI', label: 'Microsoft YaHei UI 微软雅黑', place: 'windows' },
  { value: 'DengXian', label: 'DengXian 等线', place: 'windows' },
  { value: 'Segoe UI', label: 'Segoe UI', place: 'windows' },
];

/** 代码字体的候选。 */
const CODE_FONT_CANDIDATES: readonly FontCandidate[] = [
  { value: 'Monaco', label: 'Monaco', place: 'mac' },
  { value: 'Menlo', label: 'Menlo', place: 'mac' },
  { value: 'Courier New', label: 'Courier New', place: 'both' },
  { value: 'Consolas', label: 'Consolas', place: 'windows' },
  { value: 'Cascadia Mono', label: 'Cascadia Mono', place: 'windows11' },
];

/** 两项字体各自的候选：挑字体那一层列它们，搜索也搜它们（需求 0300）。 */
export const FONT_CANDIDATES: Readonly<Record<FontNameItem, readonly FontCandidate[]>> = {
  uiFont: UI_FONT_CANDIDATES,
  codeFont: CODE_FONT_CANDIDATES,
};
