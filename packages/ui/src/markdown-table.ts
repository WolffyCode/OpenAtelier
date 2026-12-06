import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import type { ExtraProps } from 'react-markdown';

type HastElement = NonNullable<ExtraProps['node']>;
type HastNode = HastElement['children'][number];

/** 表格里的一格：排序、画图用的纯文字，和画出来的内容（里面可以有链接、代码）。 */
export interface MarkdownCell {
  readonly text: string;
  readonly content: ReactNode;
}

/** 一张表格：表头一行，下面每行的格子跟表头对齐。 */
export interface MarkdownTable {
  readonly head: readonly MarkdownCell[];
  readonly rows: readonly (readonly MarkdownCell[])[];
}

/** 一个节点里的全部文字。 */
export function textOf(node: HastNode | HastElement): string {
  if (node.type === 'text') {
    return node.value;
  }
  return node.type === 'element' ? node.children.map(textOf).join('') : '';
}

function elementsOf(children: ReactNode): readonly ReactElement<{ children?: ReactNode }>[] {
  return Children.toArray(children).filter((child) =>
    isValidElement<{ children?: ReactNode }>(child),
  );
}

function elementNodes(node: HastElement | undefined): readonly HastElement[] {
  return (node?.children ?? []).filter((child) => child.type === 'element');
}

function cellsOf(
  rowNode: HastElement | undefined,
  row: ReactElement<{ children?: ReactNode }> | undefined,
): readonly MarkdownCell[] {
  const cells = elementsOf(row?.props.children);
  return elementNodes(rowNode).map((cell, index) => ({
    text: textOf(cell).trim(),
    content: cells[index]?.props.children,
  }));
}

/** 把画好的表格拆成表头和一行一行：文字从语法树取，内容用已经画好的那一份。 */
export function markdownTableOf(node: HastElement, children: ReactNode): MarkdownTable {
  const [headNode, bodyNode] = elementNodes(node);
  const [head, body] = elementsOf(children);
  const bodyRows = elementsOf(body?.props.children);
  return {
    head: cellsOf(elementNodes(headNode)[0], elementsOf(head?.props.children)[0]),
    rows: elementNodes(bodyNode).map((row, index) => cellsOf(row, bodyRows[index])),
  };
}
