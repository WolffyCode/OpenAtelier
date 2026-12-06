import type { ProviderChoice, ProviderInfo } from '@openatelier/sdk';
import { withModel } from './chat-choice.ts';

/** 选模型弹层的四栏，从左到右。 */
export const MODEL_COLUMNS = ['cli', 'supplier', 'model', 'strength'] as const;

/** 选模型弹层的一栏，见 {@link MODEL_COLUMNS}。 */
export type ModelColumn = (typeof MODEL_COLUMNS)[number];

/** 每个 CLI 自带的模型提供方，用它自己的登录。自己加的要等三层配置，现在只有它。 */
const OFFICIAL_SUPPLIER = 'official';

/** 一栏里的一行。 */
export interface ModelRow {
  readonly id: string;
  /** 名字；「官方」这一行的名字归界面文案，是空串。 */
  readonly label: string;
  readonly isSelected: boolean;
  /** 现在生效的是它，可高亮的路径翻到别处去了：后面打勾。 */
  readonly isInUse: boolean;
  readonly isDefault: boolean;
  readonly isDisabled: boolean;
  /** 用不了的原因，原样；能用时为 `null`。 */
  readonly problem: string | null;
}

/** 算一栏要的东西：高亮的路径、现在生效的选择、CLI 列表、模型栏的搜索词。 */
export interface ModelBrowse {
  readonly path: ProviderChoice;
  readonly used: ProviderChoice | null;
  readonly providers: readonly ProviderInfo[];
  readonly query: string;
}

type ProviderModel = ProviderInfo['models'][number];

const READY = 'ready';

function providerAt(browse: ModelBrowse): ProviderInfo | undefined {
  return browse.providers.find((provider) => provider.id === browse.path.provider);
}

/** 高亮的路径停在哪个模型上；没有时为 `undefined`。 */
export function modelAt(browse: ModelBrowse): ProviderModel | undefined {
  return providerAt(browse)?.models.find((model) => model.id === browse.path.model);
}

const PLAIN_ROW = { isInUse: false, isDefault: false, isDisabled: false, problem: null } as const;

function cliRows({ providers, path, used }: ModelBrowse): ModelRow[] {
  return providers.map((provider) => {
    const isSelected = provider.id === path.provider;
    return {
      id: provider.id,
      label: provider.label,
      isSelected,
      isInUse: !isSelected && provider.id === used?.provider,
      isDefault: false,
      isDisabled: provider.status !== READY,
      problem: provider.error,
    };
  });
}

function modelRows(browse: ModelBrowse): ModelRow[] {
  const { path, used } = browse;
  const isBrowsingUsedCli = path.provider === used?.provider;
  const wanted = browse.query.trim().toLowerCase();
  return (providerAt(browse)?.models ?? [])
    .filter((model) => model.label.toLowerCase().includes(wanted))
    .map((model) => {
      const isSelected = model.id === path.model;
      return {
        ...PLAIN_ROW,
        id: model.id,
        label: model.label,
        isSelected,
        isInUse: !isSelected && isBrowsingUsedCli && model.id === used.model,
        isDefault: model.isDefault,
      };
    });
}

function strengthRows(browse: ModelBrowse): ModelRow[] {
  const { path, used } = browse;
  const model = modelAt(browse);
  const isBrowsingUsedModel = path.provider === used?.provider && path.model === used.model;
  return (model?.thinkingOptions ?? []).map((option) => {
    const isSelected = option.id === path.thinkingOptionId;
    return {
      ...PLAIN_ROW,
      id: option.id,
      label: option.label,
      isSelected,
      isInUse: !isSelected && isBrowsingUsedModel && option.id === used.thinkingOptionId,
      isDefault: option.id === model?.defaultThinkingOptionId,
    };
  });
}

const ROWS_OF: Readonly<Record<ModelColumn, (browse: ModelBrowse) => ModelRow[]>> = {
  cli: cliRows,
  supplier: () => [{ ...PLAIN_ROW, id: OFFICIAL_SUPPLIER, label: '', isSelected: true }],
  model: modelRows,
  strength: strengthRows,
};

/** 一栏里的行：左边几栏高亮的是谁，这一栏就列谁下面的。 */
export function modelRowsOf(column: ModelColumn, browse: ModelBrowse): readonly ModelRow[] {
  return ROWS_OF[column](browse);
}

/** 走到某一行以后的路径：换 CLI 用它上次的模型和强度（`recall`），换模型时有原来那档强度就留着。 */
export function pathThrough(
  browse: ModelBrowse,
  step: { readonly column: ModelColumn; readonly id: string },
  recall: (providerId: string) => ProviderChoice | null,
): ProviderChoice {
  const { path } = browse;
  const provider = providerAt(browse);
  if (step.column === 'cli') {
    return step.id === path.provider ? path : (recall(step.id) ?? path);
  }
  if (step.column === 'model' && provider !== undefined) {
    return withModel(path, provider, step.id);
  }
  return step.column === 'strength' ? { ...path, thinkingOptionId: step.id } : path;
}

/** 点这一栏算不算选定：CLI、模型提供方只是翻看，模型、强度才算。照内部引擎的客户端，免得随手一点就换过去。 */
export function isCommittingColumn(column: ModelColumn): boolean {
  return column === 'model' || column === 'strength';
}

/** 往左、往右走一栏，到头就停。没有强度可选的模型走不进强度栏。 */
export function columnBeside(
  column: ModelColumn,
  direction: -1 | 1,
  hasStrengths: boolean,
): ModelColumn {
  const columns: readonly ModelColumn[] = MODEL_COLUMNS.filter(
    (each) => hasStrengths || each !== 'strength',
  );
  return columns[columns.indexOf(column) + direction] ?? column;
}

/** 往上、往下走到的那一行，跳过用不了的；到头就停。没有能走的行时为 `undefined`。 */
export function rowBeside(rows: readonly ModelRow[], direction: -1 | 1): ModelRow | undefined {
  const usable = rows.filter((row) => !row.isDisabled);
  const index = usable.findIndex((row) => row.isSelected);
  return index < 0 ? usable[0] : (usable[index + direction] ?? usable[index]);
}

/** 按钮上显示的：CLI 和模型的名字（没有名字用 id），能选哪几档强度、现在是第几档。 */
export interface ChosenModel {
  readonly cli: string;
  readonly cliName: string;
  readonly modelName: string;
  readonly strengths: readonly { readonly id: string; readonly label: string }[];
  /** 现在那一档在 `strengths` 里排第几；都不是时为 -1。 */
  readonly level: number;
}

/** 现在的选择写在按钮上是什么样，见 {@link ChosenModel}。 */
export function chosenModelOf(
  choice: ProviderChoice,
  providers: readonly ProviderInfo[],
): ChosenModel {
  const provider = providers.find((each) => each.id === choice.provider);
  const names = { cli: choice.provider, cliName: provider?.label ?? choice.provider };
  const model = provider?.models.find((each) => each.id === choice.model);
  if (model === undefined) {
    return { ...names, modelName: choice.model ?? '', strengths: [], level: -1 };
  }
  const strengthId = choice.thinkingOptionId ?? model.defaultThinkingOptionId;
  const level = model.thinkingOptions.findIndex((option) => option.id === strengthId);
  return { ...names, modelName: model.label, strengths: model.thinkingOptions, level };
}
