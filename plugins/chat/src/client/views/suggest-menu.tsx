import { formatMessage } from '@openatelier/sdk';
import { FileBadge, Icon, joinClassNames, subtleScrollbar, useText } from '@openatelier/ui';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import type { HitRange } from '../models/match-rank.ts';
import { keepPlaced } from './chat-popover.tsx';
import styles from './suggest.module.css';
import type { Suggest, SuggestOption } from './use-suggest.ts';

const MANUAL = 'manual';
const LISTBOX = 'listbox';
const OPTION = 'option';
const SELECTED = '[aria-selected="true"]';
const STATUS = 'status';
const PLAIN_BUTTON = 'button';
const FOLDER_ICON = 'folder';
const COMMAND_ICON = 'square-terminal';
const SKILL_ICON = 'sparkles';
const ICON_SIZE = 14;
const SLASH = '/';
// 取命令快的时候直接出列表，慢了才写「正在取」，跟内部引擎的输入框一样
const LOADING_AFTER_MS = 300;

/** 命中的字标亮。 */
function Marked(props: { readonly text: string; readonly hits: readonly HitRange[] }): ReactNode {
  const { text, hits } = props;
  const pieces = hits.map((hit, index) => {
    const previous = hits[index - 1];
    const from = previous === undefined ? 0 : previous.start + previous.length;
    return {
      plain: text.slice(from, hit.start),
      marked: text.slice(hit.start, hit.start + hit.length),
    };
  });
  const last = hits.at(-1);
  return (
    <>
      {pieces.map((piece, index) => (
        <span key={index}>
          {piece.plain}
          <mark>{piece.marked}</mark>
        </span>
      ))}
      {text.slice(last === undefined ? 0 : last.start + last.length)}
    </>
  );
}

function OptionContent(props: { readonly option: SuggestOption }): ReactNode {
  const { option } = props;
  if (option.kind === 'file') {
    const { path, kind } = option.file;
    return (
      <>
        {kind === 'dir' ? <Icon name={FOLDER_ICON} size={ICON_SIZE} /> : <FileBadge path={path} />}
        <span className={styles.path}>
          <Marked text={path} hits={option.hits} />
        </span>
      </>
    );
  }
  const { name, description, argumentHint, kind } = option.command;
  return (
    <>
      <Icon name={kind === 'skill' ? SKILL_ICON : COMMAND_ICON} size={ICON_SIZE} />
      <span className={styles.name}>
        {SLASH}
        <Marked text={name} hits={option.hits} />
      </span>
      {argumentHint === null ? null : <span className={styles.hint}>{argumentHint}</span>}
      <span className={styles.description}>{description}</span>
    </>
  );
}

function optionKey(option: SuggestOption): string {
  return option.kind === 'file' ? option.file.path : option.command.name;
}

/** 等得够久了没有；菜单关了重新计。 */
function useWaitedLong(isWaiting: boolean): boolean {
  const [hasWaited, setWaited] = useState(false);
  useEffect(() => {
    if (!isWaiting) {
      return undefined;
    }
    const timer = setTimeout(() => setWaited(true), LOADING_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setWaited(false);
    };
  }, [isWaiting]);
  return hasWaited;
}

/** 文件和命令各自的那几句：没查成、正在查、没有对得上的。 */
function statusTextsOf(text: ChatText, isFile: boolean) {
  if (isFile) {
    return {
      failed: text.suggestFilesFailed,
      loading: text.suggestFilesLoading,
      none: text.suggestNoFiles,
    };
  }
  return {
    failed: text.suggestCommandsFailed,
    loading: text.suggestCommandsLoading,
    none: text.suggestNoCommands,
  };
}

/** 没有能选的时候写一行：先选目录、正在查、没查成（能重试）、没有对得上的。 */
function StatusRow(props: {
  readonly suggest: Suggest;
  readonly onRetry: () => void;
  readonly onPickFolder: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { lookup, trigger } = props.suggest;
  const statusTexts = statusTextsOf(text, trigger?.kind === 'file');
  if (props.suggest.isFolderMissing) {
    return (
      <div className={styles.status} role={STATUS}>
        <span>{text.suggestFilesNeedFolder}</span>
        <button type={PLAIN_BUTTON} onClick={props.onPickFolder}>
          {text.suggestPickFolder}
        </button>
      </div>
    );
  }
  if (lookup?.status === 'failed') {
    return (
      <div className={styles.status} role={STATUS}>
        <span>{formatMessage(statusTexts.failed, { reason: lookup.error ?? '' })}</span>
        <button type={PLAIN_BUTTON} onClick={props.onRetry}>
          {text.retry}
        </button>
      </div>
    );
  }
  if (lookup === null || lookup.status === 'loading') {
    return (
      <div className={styles.status} role={STATUS}>
        {statusTexts.loading}
      </div>
    );
  }
  return (
    <div className={styles.status} role={STATUS}>
      {statusTexts.none}
    </div>
  );
}

/** 摆在输入框正上方、跟输入框一样宽；放进浏览器的顶层，不会被卡片裁掉，也不抢焦点。 */
function usePlacedAbove(isShown: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    const anchor = menu?.parentElement ?? null;
    if (!isShown || menu === null || anchor === null) {
      return undefined;
    }
    menu.style.width = `${anchor.getBoundingClientRect().width}px`;
    menu.showPopover();
    return keepPlaced(menu, anchor);
  }, [isShown]);
  return ref;
}

/** 列的东西、选中的那项变了，就把选中的滚进来；别的重画不动，免得跟用户自己滚的打架。 */
function useSelectedInView(menuRef: RefObject<HTMLDivElement | null>, suggest: Suggest): void {
  const shownRef = useRef('');
  const { trigger, options, selectedIndex } = suggest;
  const shown = [trigger?.query, options.length, selectedIndex].join();
  useLayoutEffect(() => {
    if (shownRef.current !== shown) {
      shownRef.current = shown;
      menuRef.current?.querySelector(SELECTED)?.scrollIntoView({ block: 'nearest' });
    }
  });
}

/** 有能选的、查完了就弹；还在查的等够了才弹，免得闪一下「正在查」。 */
function useShown(suggest: Suggest): boolean {
  const { trigger, options, lookup } = suggest;
  const isPending = !suggest.isFolderMissing && (lookup === null || lookup.status === 'loading');
  const isEmptyAndPending = trigger !== null && options.length === 0 && isPending;
  const hasWaited = useWaitedLong(isEmptyAndPending);
  return trigger !== null && (!isEmptyAndPending || hasWaited);
}

/** `@`、`/` 的菜单：最匹配的在最下面，离光标最近；鼠标点、键盘选都行，键盘由输入框转过来。 */
export function SuggestMenu(props: {
  readonly suggest: Suggest;
  readonly onRetry: () => void;
  readonly onPickFolder: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { suggest } = props;
  const isShown = useShown(suggest);
  const menuRef = usePlacedAbove(isShown);
  useSelectedInView(menuRef, suggest);
  if (!isShown) {
    return null;
  }
  const label = suggest.trigger?.kind === 'file' ? text.suggestFiles : text.suggestCommands;
  return (
    <div
      ref={menuRef}
      popover={MANUAL}
      className={joinClassNames(styles.menu, subtleScrollbar)}
      // 按在菜单上不让输入框丢焦点
      onMouseDown={(event) => event.preventDefault()}
    >
      {suggest.options.length === 0 ? (
        <StatusRow suggest={suggest} onRetry={props.onRetry} onPickFolder={props.onPickFolder} />
      ) : (
        <div role={LISTBOX} aria-label={label}>
          {suggest.options.map((option, index) => (
            <div
              key={optionKey(option)}
              role={OPTION}
              aria-selected={index === suggest.selectedIndex}
              className={styles.option}
              onClick={() => suggest.choose(option)}
            >
              <OptionContent option={option} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
