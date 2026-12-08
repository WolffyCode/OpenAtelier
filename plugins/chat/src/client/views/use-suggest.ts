import type { AgentCommand, WorkspaceFile } from '@openatelier/sdk';
import { useEffect, useState, type KeyboardEvent } from 'react';
import {
  composerTriggerOf,
  withCommand,
  withFile,
  type ComposerTrigger,
  type ReplacedText,
} from '../models/composer-trigger.ts';
import type { ComposerLookups, Lookup } from '../models/composer-lookups.ts';
import { matchOf, rankedBy, type HitRange } from '../models/match-rank.ts';

/** 菜单里的一项。 */
export type SuggestOption =
  | { readonly kind: 'file'; readonly file: WorkspaceFile; readonly hits: readonly HitRange[] }
  | {
      readonly kind: 'command';
      readonly command: AgentCommand;
      readonly hits: readonly HitRange[];
    };

/** `@`、`/` 要的东西：查到的结果，和怎么发起查询。 */
export interface SuggestSource {
  readonly lookups: ComposerLookups;
  /** 对话有没有目录：没有时打 @ 只说先选目录（不放项目的草稿）。 */
  readonly hasWorkspace: boolean;
  /** 有没有能列命令的 CLI：草稿还没选 CLI 时没有。 */
  readonly hasCli: boolean;
  /** 对话建出来了：一打开就先取命令表（照内部引擎的客户端）；草稿打 `/` 才取。 */
  readonly isLive: boolean;
  readonly onSearchFiles: (query: string) => void;
  readonly onLoadCommands: (isRetry: boolean) => void;
}

// 打字停一会儿再查文件，跟内部引擎的输入框一样
const SEARCH_DELAY_MS = 180;
const SKILL = 'skill';

const NOT_FOUND = -1;

// 一项在这一次菜单里的身份：文件是路径，命令是名字
function optionKeyOf(option: SuggestOption): string {
  return option.kind === 'file' ? option.file.path : option.command.name;
}

// 菜单在输入框上面：最匹配的放最下面，离光标最近
function optionsOf(trigger: ComposerTrigger, lookups: ComposerLookups): readonly SuggestOption[] {
  if (trigger.kind === 'file') {
    const files = lookups.files?.items ?? [];
    return files
      .map((file) => ({
        kind: 'file' as const,
        file,
        hits: matchOf(file.path, trigger.query)?.hits ?? [],
      }))
      .toReversed();
  }
  const commands = lookups.commands?.items ?? [];
  const usable = trigger.isAtStart ? commands : commands.filter((each) => each.kind === SKILL);
  return rankedBy(usable, trigger.query, (command) => command.name)
    .map(({ item, hits }) => ({ kind: 'command' as const, command: item, hits }))
    .toReversed();
}

/** 打 `@` 时停一下再查；建出来的对话一打开、草稿打 `/` 时取一次命令（十分钟里取过的直接用）。 */
function useLookups(trigger: ComposerTrigger | null, source: SuggestSource): void {
  const { onSearchFiles, onLoadCommands, isLive } = source;
  const fileQuery = trigger?.kind === 'file' ? trigger.query : null;
  const isCommandOpen = trigger?.kind === 'command';
  useEffect(() => {
    if (fileQuery === null) {
      return undefined;
    }
    const timer = setTimeout(
      () => onSearchFiles(fileQuery),
      fileQuery === '' ? 0 : SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [fileQuery, onSearchFiles]);
  useEffect(() => {
    if (isCommandOpen || isLive) {
      onLoadCommands(false);
    }
  }, [isCommandOpen, isLive, onLoadCommands]);
}

function usableTrigger(
  trigger: ComposerTrigger | null,
  source: SuggestSource,
): ComposerTrigger | null {
  if (trigger === null) {
    return null;
  }
  // 没有目录也留着 @：菜单里说先选目录，不然打了 @ 什么反应都没有（需求 0137）
  const isUsable = trigger.kind === 'file' || source.hasCli;
  return isUsable ? trigger : null;
}

/** 用户用 ↑↓ 选过的那一项：在哪个查询下选的、选的是哪一项。 */
interface SuggestChoice {
  readonly query: string;
  readonly key: string;
}

/** 菜单的状态和按键。 */
export interface Suggest {
  readonly trigger: ComposerTrigger | null;
  /** 打了 @，可这个草稿还没有目录：菜单里只说先选目录。 */
  readonly isFolderMissing: boolean;
  readonly lookup: Lookup<unknown> | null;
  readonly options: readonly SuggestOption[];
  readonly selectedIndex: number;
  readonly choose: (option: SuggestOption) => void;
  readonly setCursor: (cursor: number) => void;
  /** 输入框里按的键先给它；接了返回真。 */
  readonly press: (event: KeyboardEvent) => boolean;
}

type MenuActions = Partial<Record<string, () => void>>;

function menuActions(menu: {
  readonly selected: SuggestOption | undefined;
  readonly move: (step: number) => void;
  readonly choose: (option: SuggestOption) => void;
  readonly dismiss: () => void;
}): MenuActions {
  const { selected, move, choose, dismiss } = menu;
  if (selected === undefined) {
    return { Escape: dismiss };
  }
  return {
    Escape: dismiss,
    ArrowUp: () => move(-1),
    ArrowDown: () => move(1),
    Enter: () => choose(selected),
    Tab: () => choose(selected),
  };
}

// 带修饰键的、输入法正在拼字时的不归菜单
function pressMenu(event: KeyboardEvent, actions: MenuActions): boolean {
  const hasModifier = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
  const action = actions[event.key];
  if (hasModifier || event.nativeEvent.isComposing || action === undefined) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  action();
  return true;
}

/**
 * 选中的是第几项：认用户选的那一项本身，不是它排第几，查询结果晚到、重排时那项还在就还选着；
 * 没选过、换了查询或那项没了，选最下面那项（最匹配的）。
 */
function selectedIndexOf(
  options: readonly SuggestOption[],
  choice: SuggestChoice | null,
  query: string | undefined,
): number {
  const lastIndex = options.length - 1;
  if (choice === null || choice.query !== query) {
    return lastIndex;
  }
  const chosenIndex = options.findIndex((option) => optionKeyOf(option) === choice.key);
  return chosenIndex === NOT_FOUND ? lastIndex : chosenIndex;
}

/**
 * 输入框里的 `@` 和 `/`：光标在哪个记号上、列哪些、选中哪一项。↑↓ 选，↩ 和 Tab 选定，Esc 关掉这一次
 * （挪到别的记号上再弹）。`onReplace` 把换好的文字和光标交回输入框。
 */
export function useSuggest(
  text: string,
  source: SuggestSource,
  onReplace: (next: ReplacedText) => void,
): Suggest {
  const [cursor, setCursor] = useState(text.length);
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);
  const [choice, setChoice] = useState<SuggestChoice | null>(null);
  const found = usableTrigger(composerTriggerOf(text, cursor), source);
  const trigger = found !== null && found.start === dismissedStart ? null : found;
  const isFolderMissing = trigger?.kind === 'file' && !source.hasWorkspace;
  // 没有目录时 @ 还弹，只是不查文件
  const lookedUp = isFolderMissing ? null : trigger;
  useLookups(lookedUp, source);
  const options = lookedUp === null ? [] : optionsOf(lookedUp, source.lookups);
  const selectedIndex = selectedIndexOf(options, choice, trigger?.query);
  const choose = (option: SuggestOption) => {
    if (trigger === null) {
      return;
    }
    const next =
      option.kind === 'file'
        ? withFile(text, trigger, option.file.path)
        : withCommand(text, trigger, option.command.name);
    setCursor(next.cursor);
    setDismissedStart(null);
    onReplace(next);
  };
  const move = (step: number) => {
    const index = (selectedIndex + step + options.length) % options.length;
    const option = options[index];
    if (option !== undefined) {
      setChoice({ query: trigger?.query ?? '', key: optionKeyOf(option) });
    }
  };
  const dismiss = () => setDismissedStart(trigger?.start ?? null);
  const selected = options[selectedIndex];
  const actions = menuActions({ selected, move, choose, dismiss });
  return {
    trigger,
    isFolderMissing,
    lookup: trigger?.kind === 'file' ? source.lookups.files : source.lookups.commands,
    options,
    selectedIndex,
    choose,
    setCursor: (next) => {
      setCursor(next);
      // 光标离开了关掉的那个记号，再回来就重新弹
      if (composerTriggerOf(text, next)?.start !== dismissedStart) {
        setDismissedStart(null);
      }
    },
    press: (event) => trigger !== null && pressMenu(event, actions),
  };
}
