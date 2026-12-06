import type { ProviderChoice, ProviderInfo } from '@openatelier/sdk';
import {
  columnBeside,
  isCommittingColumn,
  modelAt,
  modelRowsOf,
  pathThrough,
  rowBeside,
  type ModelBrowse,
  type ModelColumn,
} from './model-path.ts';

/** 选模型弹层开着时的样子：停在哪一栏、高亮的路径、模型栏的搜索词、是不是一次只显示一栏。 */
export interface OpenModelPicker {
  readonly column: ModelColumn;
  readonly path: ProviderChoice;
  readonly query: string;
  readonly isSingle: boolean;
}

/** 弹层外面给的东西：现在生效的选择、CLI 列表、换到某个 CLI 会用什么。 */
export interface ModelPickerContext {
  readonly used: ProviderChoice | null;
  readonly providers: readonly ProviderInfo[];
  readonly recall: (providerId: string) => ProviderChoice | null;
}

/** 走了一步以后：弹层的新样子，以及选定了什么（只是翻看时为 `null`）。 */
export interface ModelPickerStep {
  readonly open: OpenModelPicker;
  readonly committed: ProviderChoice | null;
}

const COLUMN_KEYS: Readonly<Record<string, -1 | 1>> = { ArrowLeft: -1, ArrowRight: 1 };
const ROW_KEYS: Readonly<Record<string, -1 | 1>> = { ArrowUp: -1, ArrowDown: 1 };
const ENTER = 'Enter';

/** 弹层此刻在翻看什么，交给 `modelRowsOf` 算每一栏。 */
export function browseOf(open: OpenModelPicker, context: ModelPickerContext): ModelBrowse {
  return {
    path: open.path,
    used: context.used,
    providers: context.providers,
    query: open.query,
  };
}

function columnAfter(open: OpenModelPicker, direction: -1 | 1, browse: ModelBrowse): ModelColumn {
  const hasStrengths = (modelAt(browse)?.thinkingOptions.length ?? 0) > 0;
  return columnBeside(open.column, direction, hasStrengths);
}

/** 点了一项：前两栏只是翻看，模型、强度才选定。选完模型接着选强度；一次一栏时点哪一栏都往里走。 */
export function afterPick(
  open: OpenModelPicker,
  picked: { readonly column: ModelColumn; readonly id: string },
  context: ModelPickerContext,
): ModelPickerStep {
  const browse = browseOf(open, context);
  const path = pathThrough(browse, picked, context.recall);
  const at: OpenModelPicker = {
    ...open,
    path,
    column: picked.column,
    query: picked.column === 'cli' ? '' : open.query,
  };
  const shouldAdvance = open.isSingle || picked.column === 'model';
  const column = shouldAdvance ? columnAfter(at, 1, { ...browse, path }) : picked.column;
  return {
    open: { ...at, column },
    committed: isCommittingColumn(picked.column) ? path : null,
  };
}

/** 往左、往右走一栏。 */
export function afterColumnMove(
  open: OpenModelPicker,
  direction: -1 | 1,
  context: ModelPickerContext,
): OpenModelPicker {
  return { ...open, column: columnAfter(open, direction, browseOf(open, context)) };
}

function afterEnter(open: OpenModelPicker, context: ModelPickerContext): ModelPickerStep {
  const rows = modelRowsOf(open.column, browseOf(open, context));
  const selected = rows.find((row) => row.isSelected);
  if (!isCommittingColumn(open.column) || selected === undefined) {
    return { open: afterColumnMove(open, 1, context), committed: null };
  }
  return afterPick(open, { column: open.column, id: selected.id }, context);
}

/** 弹层里按了一个键：←→ 换栏，↑↓ 在栏里走（只是翻看），↩ 在前两栏往右、在后两栏选定。别的键为 `null`。 */
export function afterKey(
  open: OpenModelPicker,
  key: string,
  context: ModelPickerContext,
): ModelPickerStep | null {
  if (key === ENTER) {
    return afterEnter(open, context);
  }
  const columnStep = COLUMN_KEYS[key];
  if (columnStep !== undefined) {
    return { open: afterColumnMove(open, columnStep, context), committed: null };
  }
  const rowStep = ROW_KEYS[key];
  if (rowStep === undefined) {
    return null;
  }
  const browse = browseOf(open, context);
  const row = rowBeside(modelRowsOf(open.column, browse), rowStep);
  const path =
    row === undefined
      ? open.path
      : pathThrough(browse, { column: open.column, id: row.id }, context.recall);
  return { open: { ...open, path }, committed: null };
}
