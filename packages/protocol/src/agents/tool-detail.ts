import { z } from 'zod';
import { jsonValueSchema } from '../json.ts';

// 每一类工具调用的细节，字段照内部引擎 0.19.1 的 ToolCallDetail 原样，type 也照它的取值

/** `tool.shell`：跑一条命令。 */
export const shellDetailSchema = z.object({
  type: z.literal('shell'),
  command: z.string(),
  cwd: z.string().optional(),
  output: z.string().optional(),
  exitCode: z.number().int().nullable().optional(),
});

/** `tool.read`：读一个文件。 */
export const readDetailSchema = z.object({
  type: z.literal('read'),
  filePath: z.string(),
  content: z.string().optional(),
  offset: z.number().int().optional(),
  limit: z.number().int().optional(),
});

/** `tool.edit`：改一个文件。 */
export const editDetailSchema = z.object({
  type: z.literal('edit'),
  filePath: z.string(),
  oldString: z.string().optional(),
  newString: z.string().optional(),
  unifiedDiff: z.string().optional(),
});

/** `tool.write`：写一个文件。 */
export const writeDetailSchema = z.object({
  type: z.literal('write'),
  filePath: z.string(),
  content: z.string().optional(),
});

/** `tool.search`：搜文件、搜内容或者搜网页。 */
export const searchDetailSchema = z.object({
  type: z.literal('search'),
  query: z.string(),
  toolName: z.enum(['search', 'grep', 'glob', 'web_search']).optional(),
  content: z.string().optional(),
  filePaths: z.array(z.string()).optional(),
  webResults: z.array(z.object({ title: z.string(), url: z.string() })).optional(),
  annotations: z.array(z.string()).optional(),
  numFiles: z.number().int().optional(),
  numMatches: z.number().int().optional(),
  durationMs: z.number().optional(),
  durationSeconds: z.number().optional(),
  truncated: z.boolean().optional(),
  mode: z.enum(['content', 'files_with_matches', 'count']).optional(),
});

/** `tool.fetch`：取一个网页。 */
export const fetchDetailSchema = z.object({
  type: z.literal('fetch'),
  url: z.string(),
  prompt: z.string().optional(),
  result: z.string().optional(),
  code: z.number().int().optional(),
  codeText: z.string().optional(),
  bytes: z.number().int().optional(),
  durationMs: z.number().optional(),
});

/** `tool.worktreeSetup`：建 worktree 并跑它的准备命令。 */
export const worktreeSetupDetailSchema = z.object({
  type: z.literal('worktree_setup'),
  worktreePath: z.string(),
  branchName: z.string(),
  log: z.string(),
  commands: z.array(
    z.object({
      index: z.number().int(),
      command: z.string(),
      cwd: z.string(),
      log: z.string(),
      status: z.enum(['running', 'completed', 'failed']),
      exitCode: z.number().int().nullable(),
      durationMs: z.number().optional(),
    }),
  ),
  truncated: z.boolean().optional(),
});

/** `tool.subAgent`：CLI 自己起的子 agent。 */
export const subAgentDetailSchema = z.object({
  type: z.literal('sub_agent'),
  subAgentType: z.string().optional(),
  description: z.string().optional(),
  childSessionId: z.string().optional(),
  log: z.string().optional(),
  actions: z
    .array(
      z.object({ index: z.number().int(), toolName: z.string(), summary: z.string().optional() }),
    )
    .optional(),
});

/** `tool.text`：只有一段文字的工具调用。 */
export const plainTextDetailSchema = z.object({
  type: z.literal('plain_text'),
  label: z.string().optional(),
  text: z.string().optional(),
  icon: z.string().optional(),
});

/** `tool.plan`：agent 交出来的计划。 */
export const planDetailSchema = z.object({ type: z.literal('plan'), text: z.string() });

/** `tool.unknown`：认不出是哪一类的工具调用，原样带着输入和输出。 */
export const unknownDetailSchema = z.object({
  type: z.literal('unknown'),
  input: jsonValueSchema.nullable(),
  output: jsonValueSchema.nullable(),
});

/**
 * 工具调用的细节，按种类区分。待处理的权限请求里的 `detail` 也是它：请求要执行的那次调用长什么样。
 * `type` 照内部引擎的取值。
 */
export const toolDetailSchema = z.discriminatedUnion('type', [
  shellDetailSchema,
  readDetailSchema,
  editDetailSchema,
  writeDetailSchema,
  searchDetailSchema,
  fetchDetailSchema,
  worktreeSetupDetailSchema,
  subAgentDetailSchema,
  plainTextDetailSchema,
  planDetailSchema,
  unknownDetailSchema,
]);

/** 工具调用的细节，见 {@link toolDetailSchema}。 */
export type ToolDetail = z.output<typeof toolDetailSchema>;
