// 选择器几个视图共用的东西：模型句柄的类型、当前语言的文案、路径怎么写给人看、滚动区域的视野、小提示、点一行做什么
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import { useDisplayText, useLocale, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { messages } from '../../../i18n/messages.ts';
import { displayPath, type PathStyle } from '../models/path-input.ts';
import { isFolder, type PickerRow } from '../models/picker-rows.ts';
import type { PickerState } from '../models/picker-session.ts';
import type { PickerModel } from '../models/picker.ts';
import { scrollTopToRevealRow, type Viewport } from '../models/visible-range.ts';
import type { TextContext } from './entry-text.ts';

/** 选择器模型的句柄。 */
export type PickerHandle = ModelHandleOf<PickerModel>;

/** 大多数视图要的两样：模型句柄和它此刻的状态。 */
export interface PickerViewProps {
  readonly model: PickerHandle;
  readonly state: PickerState;
}

const NO_VIEWPORT: Viewport = { scrollTop: 0, width: 0, height: 0 };
// 照效果稿：提示停这么久自己消失
const TOAST_MS = 2200;
const POSIX_ROOT = '/';

/** 当前语言和它的文案。 */
export function useTextContext(): TextContext {
  return { text: useText(messages), locale: useLocale() };
}

/**
 * 路径写给人看的样子：Mac、Linux 上主目录下的写成 `~/…`。主目录来自后台给的常用位置；哪种写法看主目录是不是 `/` 开头
 * （后台算好的路径，不是用户打的）。常用位置还没到时照原样。
 */
export function usePathDisplay(state: PickerState): (path: string) => string {
  const home = state.places?.favorites.find((place) => place.kind === 'home')?.path;
  if (home === undefined) {
    return (path) => path;
  }
  const style: PathStyle = home.startsWith(POSIX_ROOT) ? 'posix' : 'windows';
  return (path) => displayPath(path, home, style);
}

function viewportOf(element: HTMLElement): Viewport {
  return { scrollTop: element.scrollTop, width: element.clientWidth, height: element.clientHeight };
}

/** 一个滚动区域此刻的视野：滚到哪、多宽多高；滚动和大小变了都更新。滚动区域跟着组件一起挂上，不中途换。 */
export function useScrollViewport(scrollerRef: RefObject<HTMLElement | null>): Viewport {
  const [viewport, setViewport] = useState(NO_VIEWPORT);
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    if (element === null) {
      return undefined;
    }
    const measure = (): void => setViewport(viewportOf(element));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [scrollerRef]);
  return viewport;
}

/** 焦点那一行（图标里是焦点那一格所在的行）不在视野里时滚进来。 */
export function useRevealRow(
  scrollerRef: RefObject<HTMLElement | null>,
  row: { readonly index: number; readonly height: number },
): void {
  const { index, height } = row;
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    if (element === null || index < 0) {
      return;
    }
    const next = scrollTopToRevealRow({ index, height }, viewportOf(element));
    if (next !== element.scrollTop) {
      element.scrollTop = next;
    }
  }, [scrollerRef, index, height]);
}

/** 选择器里的小提示：给一句话就出来，停一会儿自己消失。 */
export function useToast(): [string | null, (message: string) => void] {
  const [toast, setToast] = useState<{ readonly message: string; readonly at: number } | null>(
    null,
  );
  useEffect(() => {
    if (toast === null) {
      return undefined;
    }
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  const show = useCallback((message: string) => setToast({ message, at: performance.now() }), []);
  return [toast?.message ?? null, show];
}

function gestureOf(event: MouseEvent): 'single' | 'toggle' | 'range' {
  if (event.metaKey) {
    return 'toggle';
  }
  return event.shiftKey ? 'range' : 'single';
}

/** 点不中的一行为什么点不中，照效果稿的提示；点得中时是 `undefined`。`filterLabel` 是用着的筛选的名字。 */
function refusalOf(
  row: PickerRow,
  context: {
    readonly state: PickerState;
    readonly text: TextContext['text'];
    readonly filterLabel: string;
  },
): string | undefined {
  const { text } = context;
  if (row.canClick) {
    return undefined;
  }
  if (row.entry.kind === 'symlink' && row.entry.linkTarget?.kind !== 'file') {
    return text.brokenLink;
  }
  if (context.state.options.mode === 'directory') {
    return text.onlyDirectories;
  }
  if (!row.entry.readable) {
    return formatMessage(text.noPermission, { name: row.entry.name });
  }
  return formatMessage(text.filteredOut, { filter: context.filterLabel });
}

/** 点一行、双击一行做什么：点不中的给提示；双击目录进去（没权限的只提示），双击能选的文件就是选它。 */
export function useRowActions(
  props: PickerViewProps & { readonly showToast: (message: string) => void },
) {
  const { model, state, showToast } = props;
  const { text } = useTextContext();
  const display = useDisplayText();
  const filter =
    state.filterIndex === null ? undefined : state.options.filters?.[state.filterIndex];
  const filterLabel = filter === undefined ? '' : display(filter.label);
  const click = (row: PickerRow, event: MouseEvent): void => {
    const refusal = refusalOf(row, { state, text, filterLabel });
    if (refusal !== undefined) {
      showToast(refusal);
      return;
    }
    void model.dispatch('click', { path: row.entry.path, gesture: gestureOf(event) });
  };
  const open = (row: PickerRow): void => {
    if (!row.canClick) {
      return;
    }
    if (isFolder(row.entry) && !row.entry.readable) {
      showToast(formatMessage(text.noPermission, { name: row.entry.name }));
      return;
    }
    void model
      .dispatch('click', { path: row.entry.path, gesture: 'single' })
      .then(() => model.dispatch('open', {}));
  };
  return { click, open };
}
