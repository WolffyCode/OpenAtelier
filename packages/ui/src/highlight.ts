import type { Language } from '@codemirror/language';
import { highlightCode, tagHighlighter, tags } from '@lezer/highlight';
import { useEffect, useSyncExternalStore } from 'react';
import styles from './code.module.css';

/** 一种语言的解析器。 */
export type CodeParser = Language['parser'];

/** 一行代码里颜色相同的一段。 */
export interface CodeToken {
  readonly text: string;
  readonly className: string | undefined;
}

/** 一行代码，从左到右的几段；空行是空数组。 */
export type CodeLine = readonly CodeToken[];

// 太长的不上色：解析要占住界面
const MAX_HIGHLIGHT_LENGTH = 100_000;

const highlighter = tagHighlighter([
  { tag: [tags.comment, tags.meta], class: styles.comment ?? '' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], class: styles.string ?? '' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], class: styles.number ?? '' },
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], class: styles.keyword ?? '' },
  { tag: [tags.typeName, tags.className, tags.namespace], class: styles.type ?? '' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName],
    class: styles.function ?? '',
  },
  { tag: [tags.propertyName, tags.attributeName], class: styles.property ?? '' },
  { tag: [tags.tagName, tags.heading, tags.strong], class: styles.tag ?? '' },
]);

const parsersByName = new Map<string, CodeParser | null>();
const loadingNames = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function loadParser(name: string): Promise<void> {
  if (parsersByName.has(name) || loadingNames.has(name)) {
    return;
  }
  loadingNames.add(name);
  try {
    const { resolveParser } = await import('./highlight-parsers.ts');
    parsersByName.set(name, await resolveParser(name));
  } catch {
    // 分包没取到（断网、刚更新过）：只是没有颜色，代码照常显示；没记进表里，下次再画到这种语言时重试
  } finally {
    loadingNames.delete(name);
  }
  for (const listener of listeners) {
    listener();
  }
}

/** 一种语言的解析器：`name` 是语言名或者文件名；还没加载完、不认识时为 `null`，加载完会重画。 */
export function useParser(name: string | null): CodeParser | null {
  const parser = useSyncExternalStore(subscribe, () =>
    name === null ? null : (parsersByName.get(name) ?? null),
  );
  useEffect(() => {
    if (name !== null) {
      void loadParser(name);
    }
  }, [name]);
  return parser;
}

/** 文件路径里认语言用的那一段：有扩展名用扩展名，没有用文件名（`Dockerfile`）。 */
export function languageOfPath(path: string): string {
  const fileName = path.split(/[\\/]/u).at(-1) ?? path;
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1) : fileName;
}

/** 把代码切成一行一行，有解析器就带上颜色。 */
export function codeLinesOf(code: string, parser: CodeParser | null): readonly CodeLine[] {
  if (parser === null || code.length > MAX_HIGHLIGHT_LENGTH) {
    return code
      .split('\n')
      .map((line) => (line === '' ? [] : [{ text: line, className: undefined }]));
  }
  const lines: CodeToken[][] = [[]];
  highlightCode(
    code,
    parser.parse(code),
    highlighter,
    (text, classes) =>
      lines.at(-1)?.push({ text, className: classes === '' ? undefined : classes }),
    () => lines.push([]),
  );
  return lines;
}
