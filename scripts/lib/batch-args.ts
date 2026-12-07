// 攒批命令（scripts/merge-batch.ts，需求 0096）的参数，和每份分支合到批次上时合并提交的标题

/** 一批里的一份：分支名，和指定的合并标题（没指定就按 {@link mergeTitleOf} 定）。 */
export interface BatchEntry {
  readonly branch: string;
  readonly title?: string;
}

/** 解析好的参数：要合的分支（按给的顺序），只试不合，批次从哪个引用拉。 */
export interface BatchArgs {
  readonly isDryRun: boolean;
  readonly baseRef: string;
  readonly entries: readonly BatchEntry[];
}

const DRY_RUN = '--dry-run';
const BASE_OPTION = '--base=';
const DEFAULT_BASE = 'origin/alpha';
const OPTION_PREFIX = '--';
const TITLE_SEPARATOR = '=';

function entryOf(argument: string): BatchEntry {
  const separator = argument.indexOf(TITLE_SEPARATOR);
  if (separator < 0) {
    return { branch: argument };
  }
  return { branch: argument.slice(0, separator), title: argument.slice(separator + 1) };
}

function isKnownOption(argument: string): boolean {
  return argument === DRY_RUN || argument.startsWith(BASE_OPTION);
}

// --base=<引用>：只试不合时换批次的基点，验证攒批命令自己（新脚本还没进 alpha）时用；真合只能在 origin/alpha 上
function baseRefOf(argv: readonly string[]): string {
  const option = argv.find((argument) => argument.startsWith(BASE_OPTION));
  if (option === undefined) {
    return DEFAULT_BASE;
  }
  if (!argv.includes(DRY_RUN)) {
    throw new Error(`--base 只能跟 ${DRY_RUN} 一起用：真合的批次只能从 ${DEFAULT_BASE} 拉`);
  }
  return option.slice(BASE_OPTION.length);
}

/**
 * 解析 `merge-batch` 的参数：分支按给的顺序排，`分支=标题` 指定合并标题，`--dry-run` 只走到门槛不合，
 * `--base=<引用>`（只跟 --dry-run 一起）换批次的基点。
 * @throws 没给分支、同一个分支给了两次、有不认识的选项、不试却换了基点时
 */
export function parseBatchArgs(argv: readonly string[]): BatchArgs {
  const unknownOption = argv.find(
    (argument) => argument.startsWith(OPTION_PREFIX) && !isKnownOption(argument),
  );
  if (unknownOption !== undefined) {
    throw new Error(`不认识的选项 ${unknownOption}；只认 ${DRY_RUN} 和 ${BASE_OPTION}<引用>`);
  }
  const entries = argv.filter((argument) => !argument.startsWith(OPTION_PREFIX)).map(entryOf);
  if (entries.length === 0) {
    throw new Error('至少给一个分支：pnpm merge:batch <分支>[=<合并标题>] …');
  }
  const seen = new Set<string>();
  for (const { branch } of entries) {
    if (seen.has(branch)) {
      throw new Error(`${branch} 给了两次`);
    }
    seen.add(branch);
  }
  return { isDryRun: argv.includes(DRY_RUN), baseRef: baseRefOf(argv), entries };
}

/** 定合并标题要的材料：分支名、指定的标题、分支新加的需求文档的标题（`0088 描述`）、分支上第一个提交的标题。 */
export interface TitleSources {
  readonly branch: string;
  readonly override?: string | undefined;
  readonly specHeading: string | null;
  readonly firstSubject: string | null;
}

const SPEC_HEADING = /^(\d{4}) (.+)$/u;

/**
 * 这份分支合到批次上时合并提交的标题，跟单合时的写法一样：指定了用指定的；分支新加了需求文档，
 * 写成 `<分支的类型>: <文档的描述>（<编号>）`；都没有就用分支上第一个提交的标题。
 * @throws 什么都定不出来时
 */
export function mergeTitleOf(sources: TitleSources): string {
  if (sources.override !== undefined) {
    return sources.override;
  }
  const heading = sources.specHeading === null ? null : SPEC_HEADING.exec(sources.specHeading);
  const [type] = sources.branch.split('/');
  if (heading !== null && type !== undefined) {
    const [, number, description] = heading;
    return `${type}: ${description ?? ''}（${number ?? ''}）`;
  }
  if (sources.firstSubject !== null) {
    return sources.firstSubject;
  }
  throw new Error(
    `${sources.branch} 定不出合并标题：分支里没有新的需求文档，也没有提交；在命令里用 分支=标题 指定`,
  );
}
