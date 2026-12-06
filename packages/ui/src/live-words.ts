import type { ExtraProps } from 'react-markdown';

type HastElement = NonNullable<ExtraProps['node']>;
type HastNode = HastElement['children'][number];
interface HastRoot {
  children: (HastNode | { type: 'doctype' })[];
}

/** 正在长的那个代码块带着它：没写完的先不画成图。 */
export const GROWING_PROPERTY = 'data-growing';

// 中文两个字一组、别的按空格分开，空白单独一组
const WORDS = /[一-鿿]{1,2}|[^一-鿿\s]+|\s+/gu;
const WHOLE_TAGS: ReadonlySet<string> = new Set(['code', 'pre']);

function wordNodes(value: string, className: string): HastNode[] {
  return (value.match(WORDS) ?? []).map((word) =>
    word.trim() === ''
      ? { type: 'text', value: word }
      : {
          type: 'element',
          tagName: 'span',
          properties: { className: [className] },
          children: [{ type: 'text', value: word }],
        },
  );
}

function splitWords(element: HastElement, className: string): void {
  element.children = element.children.flatMap((child) => {
    if (child.type === 'text') {
      return wordNodes(child.value, className);
    }
    if (child.type === 'element' && !WHOLE_TAGS.has(child.tagName)) {
      splitWords(child, className);
    }
    return [child];
  });
}

/**
 * 正在长的 Markdown：只把最后一块（一段、一个列表……）的字拆成一个词一个 `span`，新出来的词才会播淡入；
 * 前面写完的块是普通文字，长回复不会越写越慢。最后一块是代码块时标上「还在长」。
 */
export function rehypeLiveWords(options: { readonly wordClassName: string }) {
  return (root: HastRoot): void => {
    const last = root.children.findLast((child) => child.type === 'element');
    if (last === undefined) {
      return;
    }
    if (last.tagName === 'pre') {
      last.properties[GROWING_PROPERTY] = true;
      return;
    }
    splitWords(last, options.wordClassName);
  };
}
