import type { ProviderChoice, ProviderInfo } from '@openatelier/sdk';
import { withModel } from './chat-choice.ts';

/** 选模型弹层的四栏，从左到右。 */
export const MODEL_COLUMNS = ['cli', 'supplier', 'model', 'strength'] as const;

/** 选模型弹层的一栏，见 {@link MODEL_COLUMNS}。 */
export type ModelColumn = (typeof MODEL_COLUMNS)[number];

/** 一栏里的一行。 */
export interface ModelRow {
  readonly id: string;
  /** 名字；「官方」这一行的名字归界面文案，是空串。 */
  readonly label: string;
  /** 模型提供方那一栏的第二行：自配的写它的说明；官方的归界面文案（「用它自己的登录」），是 `null`。 */
  readonly detail: string | null;
  readonly isSelected: boolean;
  /** 现在生效的是它，可高亮的路径翻到别处去了：后面打勾。 */
  readonly isInUse: boolean;
  readonly isDefault: boolean;
  readonly isDisabled: boolean;
  /** 出了状况但还能选（引擎说这个模型提供方报错）：标橙。 */
  readonly isWarning: boolean;
  /** 用不了、出状况的原因，原样；没事时为 `null`。 */
  readonly problem: string | null;
}

/** 翻看时右边几栏先停在哪（上次用的，没用过是默认的）；不知道时为 `null`。 */
export interface Recall {
  /** 换到这个模型提供方：它上次的模型、强度、模式。 */
  readonly provider: (providerId: string) => ProviderChoice | null;
  /** 换到这个 CLI：它上次用的模型提供方，连同那个模型提供方上次的选择。 */
  readonly cli: (cli: string) => ProviderChoice | null;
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
const LOADING = 'loading';
const UNAVAILABLE = 'unavailable';
const OFFICIAL = 'official';

function providerAt(browse: ModelBrowse): ProviderInfo | undefined {
  return browse.providers.find((provider) => provider.id === browse.path.provider);
}

/** 一个提供方属于哪个 CLI；不在列表里的（被删了、还没读到）就当它自己是 CLI。 */
function cliOf(providerId: string, providers: readonly ProviderInfo[]): string {
  return providers.find((provider) => provider.id === providerId)?.cli ?? providerId;
}

/** 高亮的路径停在哪个模型上；没有时为 `undefined`。 */
export function modelAt(browse: ModelBrowse): ProviderModel | undefined {
  return providerAt(browse)?.models.find((model) => model.id === browse.path.model);
}

const PLAIN_ROW = {
  detail: null,
  isInUse: false,
  isDefault: false,
  isDisabled: false,
  isWarning: false,
  problem: null,
} as const;
const ERROR = 'error';

// 一个 CLI 一行，按它官方那一项：名字、能不能用都看它
function cliRows({ providers, path, used }: ModelBrowse): ModelRow[] {
  const pathCli = cliOf(path.provider, providers);
  const usedCli = used === null ? null : cliOf(used.provider, providers);
  return providers
    .filter((provider) => provider.source === OFFICIAL)
    .map((provider) => {
      const isSelected = provider.cli === pathCli;
      return {
        ...PLAIN_ROW,
        id: provider.cli,
        label: provider.label,
        isSelected,
        isInUse: !isSelected && provider.cli === usedCli,
        isDisabled: provider.status !== READY,
        problem: provider.error,
      };
    });
}

// 高亮的 CLI 下面的模型提供方：官方排第一，自己配的按列表顺序跟在后面
function supplierRows({ providers, path, used }: ModelBrowse): ModelRow[] {
  const pathCli = cliOf(path.provider, providers);
  const suppliers = providers.filter((provider) => provider.cli === pathCli);
  const ordered = [
    ...suppliers.filter((provider) => provider.source === OFFICIAL),
    ...suppliers.filter((provider) => provider.source !== OFFICIAL),
  ];
  return ordered.map((provider) => {
    const isSelected = provider.id === path.provider;
    const isOfficial = provider.source === OFFICIAL;
    return {
      ...PLAIN_ROW,
      id: provider.id,
      label: isOfficial ? '' : provider.label,
      detail: isOfficial ? null : provider.description,
      isSelected,
      isInUse: !isSelected && provider.id === used?.provider,
      isDisabled: provider.status === UNAVAILABLE,
      isWarning: provider.status === ERROR,
      problem: provider.status === READY ? null : provider.error,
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
  supplier: supplierRows,
  model: modelRows,
  strength: strengthRows,
};

/** 一栏里的行：左边几栏高亮的是谁，这一栏就列谁下面的。 */
export function modelRowsOf(column: ModelColumn, browse: ModelBrowse): readonly ModelRow[] {
  return ROWS_OF[column](browse);
}

// 走到一个 CLI：还是这个 CLI 就不动；是对话正在用的那个 CLI 就回到它用的模型提供方，否则回到这个 CLI 上次用的模型提供方
function pathToCli(browse: ModelBrowse, cli: string, recall: Recall): ProviderChoice {
  const { path, providers, used } = browse;
  if (cli === cliOf(path.provider, providers)) {
    return path;
  }
  const isUsedCli = used !== null && cliOf(used.provider, providers) === cli;
  return isUsedCli ? used : (recall.cli(cli) ?? path);
}

/** 走到某一行以后的路径：换 CLI、模型提供方用它上次的（`recall`），换模型时有原来那档强度就留着。 */
export function pathThrough(
  browse: ModelBrowse,
  step: { readonly column: ModelColumn; readonly id: string },
  recall: Recall,
): ProviderChoice {
  const { path } = browse;
  const provider = providerAt(browse);
  if (step.column === 'cli') {
    return pathToCli(browse, step.id, recall);
  }
  if (step.column === 'supplier') {
    return step.id === path.provider ? path : (recall.provider(step.id) ?? path);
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

/** 按钮上「模型提供方」那一段：官方、自己配的哪一个，或者列表里已经找不到它了。 */
export type ChosenSupplier =
  | { readonly kind: 'official' }
  | { readonly kind: 'custom'; readonly label: string; readonly isWarning: boolean }
  | { readonly kind: 'missing' };

/** 按钮上显示的：CLI 和模型的名字（没有名字用 id），模型提供方，能选哪几档强度、现在是第几档。 */
export interface ChosenModel {
  readonly cli: string;
  readonly cliName: string;
  readonly supplier: ChosenSupplier;
  readonly modelName: string;
  readonly strengths: readonly { readonly id: string; readonly label: string }[];
  /** 现在那一档在 `strengths` 里排第几；都不是时为 -1。 */
  readonly level: number;
  /** 这个 CLI 的模型表还在加载：按钮上写「加载中」，不写原始 id。 */
  readonly isModelLoading: boolean;
}

// 列表还没读到时不算「找不到」，先当官方
function supplierOf(
  provider: ProviderInfo | undefined,
  providers: readonly ProviderInfo[],
): ChosenSupplier {
  if (provider === undefined) {
    return providers.length === 0 ? { kind: 'official' } : { kind: 'missing' };
  }
  if (provider.source === OFFICIAL) {
    return { kind: 'official' };
  }
  return { kind: 'custom', label: provider.label, isWarning: provider.status !== READY };
}

/** 现在的选择写在按钮上是什么样，见 {@link ChosenModel}。 */
export function chosenModelOf(
  choice: ProviderChoice,
  providers: readonly ProviderInfo[],
): ChosenModel {
  const provider = providers.find((each) => each.id === choice.provider);
  const cli = cliOf(choice.provider, providers);
  const official = providers.find((each) => each.id === cli);
  const names = { cli, cliName: official?.label ?? cli, supplier: supplierOf(provider, providers) };
  const model = provider?.models.find((each) => each.id === choice.model);
  if (model === undefined) {
    // 列表到了、CLI 自己的模型表还没读完时，原始 id（claude-opus-5-5 这种）不该露出来
    const isModelLoading = provider?.status === LOADING;
    const modelName = isModelLoading ? '' : (choice.model ?? '');
    return { ...names, modelName, strengths: [], level: -1, isModelLoading };
  }
  const strengthId = choice.thinkingOptionId ?? model.defaultThinkingOptionId;
  const level = model.thinkingOptions.findIndex((option) => option.id === strengthId);
  const strengths = model.thinkingOptions;
  return { ...names, modelName: model.label, strengths, level, isModelLoading: false };
}
