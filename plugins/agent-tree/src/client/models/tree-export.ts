import {
  FS_CREATE_TEXT_MAX_LENGTH,
  MAX_TIMELINE_PAGE,
  type Agent,
  type Context,
  type HostId,
  type Locale,
  type TimelinePage,
} from '@openatelier/sdk';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import {
  markdownFileNameOf,
  markdownHeaderOf,
  markdownOfPage,
  markdownWordsOf,
  type MarkdownWords,
} from './conversation-markdown.ts';

// 导出为 Markdown 文件（需求 0160）：选好目录以后从最后一页往前一页页拉历史，拉一页就写成文字、扔掉条目，
// 手里只有一页条目和写好的字；字超过一次能写的上限就停下不导，不把整段历史都攒在内存里。

// 同一种用法记住上次导到哪个目录
const EXPORT_MEMORY_KEY = 'openatelier.agent-tree/export-markdown';

/** 要导出的：哪台 host 上的哪个对话、它在项目里时的目录（不带目录的为 `null`）、文件里的字用哪种语言。 */
export interface ExportRequest {
  readonly hostId: HostId;
  readonly agent: Agent;
  readonly folderPath: string | null;
  readonly locale: Locale;
}

/** 导出的结果：写好了在哪、用户没选目录、对话太长导不出。出错由调用方接。 */
export type ExportOutcome =
  | { readonly kind: 'exported'; readonly path: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'tooLong' };

/**
 * 让用户选一个目录，把这个对话写成 `<标题>.md` 放进去；重名时换成「标题 2.md」，不覆盖已有的文件。
 * @throws 拉历史、写文件失败时（`RemoteError`）
 */
export async function exportConversation(
  ctx: Context,
  request: ExportRequest,
): Promise<ExportOutcome> {
  const picked = await ctx.filePicker.pick({
    hostId: request.hostId,
    lockHost: true,
    mode: 'directory',
    title: treeMessages.ref('exportPickTitle'),
    confirmLabel: treeMessages.ref('exportPickConfirm'),
    rememberKey: EXPORT_MEMORY_KEY,
  });
  const parent = picked?.paths[0];
  if (parent === undefined) {
    return { kind: 'cancelled' };
  }
  const words = markdownWordsOf(request.locale, request.agent.provider);
  const header = markdownHeaderOf(request.agent, request.folderPath, words);
  const body = await bodyOf(ctx, request, {
    words,
    limit: FS_CREATE_TEXT_MAX_LENGTH - header.length,
  });
  if (body === null) {
    return { kind: 'tooLong' };
  }
  const created = await ctx.fs.call('createFile', {
    hostId: request.hostId,
    parent,
    name: markdownFileNameOf(request.agent.title, words.text.untitled),
    text: `${header}${body}`,
    onConflict: 'keepBoth',
  });
  return { kind: 'exported', path: created.path };
}

// 从最后一页往前拉，每页写成字；字数超过 `limit` 就回 null
async function bodyOf(
  ctx: Context,
  request: ExportRequest,
  writing: { readonly words: MarkdownWords; readonly limit: number },
): Promise<string | null> {
  const ref = { hostId: request.hostId, agentId: request.agent.id };
  const newestFirst: string[] = [];
  let length = 0;
  let page: TimelinePage | null = await ctx.agents.call('fetchTimeline', {
    ...ref,
    direction: 'tail',
    limit: MAX_TIMELINE_PAGE,
  });
  while (page !== null) {
    const chunk = markdownOfPage(page.items, writing.words);
    length += chunk.length;
    if (length > writing.limit) {
      return null;
    }
    newestFirst.push(chunk);
    page =
      page.hasOlder && page.start !== null
        ? await ctx.agents.call('fetchTimeline', {
            ...ref,
            direction: 'before',
            cursor: page.start,
            limit: MAX_TIMELINE_PAGE,
          })
        : null;
  }
  return newestFirst.toReversed().join('');
}
