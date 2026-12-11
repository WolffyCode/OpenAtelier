import type { ConversationItem } from '@openatelier/sdk';

/** 一轮里对一个文件的一次改动。 */
type FileEdit =
  | Extract<ConversationItem, { kind: 'tool.edit' }>['data']['detail']
  | Extract<ConversationItem, { kind: 'tool.write' }>['data']['detail'];

/** 一轮里改过的一个文件：几次改动按先后排。 */
export interface FileChange {
  readonly filePath: string;
  readonly edits: readonly FileEdit[];
}

/** 这一轮用改文件、写文件工具改过哪些文件，按第一次改的先后；没改成的不算。命令里改的看不出来。 */
export function turnChangesOf(turn: readonly ConversationItem[]): readonly FileChange[] {
  const editsByPath = new Map<string, FileEdit[]>();
  for (const item of turn) {
    const isEdit = item.kind === 'tool.edit' || item.kind === 'tool.write';
    if (!isEdit || item.data.status !== 'completed') {
      continue;
    }
    const { detail } = item.data;
    const edits = editsByPath.get(detail.filePath) ?? [];
    editsByPath.set(detail.filePath, [...edits, detail]);
  }
  return [...editsByPath].map(([filePath, edits]) => ({ filePath, edits }));
}
