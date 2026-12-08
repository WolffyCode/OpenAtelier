import {
  defineModel,
  jsonValueSchema,
  z,
  type CommandContext,
  type CommandSpecs,
  type Context,
  type FsFileContent,
} from '@openatelier/sdk';
import { fileTargetSchema, type FileTarget } from './file-scene.ts';
import { untilHostOnline } from './host-online.ts';
import { failureOf, type ReadFailure } from './read-failure.ts';

/** 看文件的卡的状态：哪个文件、读到的内容。`content` 只在 `ready` 时有。 */
export interface TextFileState {
  readonly file: FileTarget;
  readonly phase: 'loading' | 'ready' | 'failed';
  readonly content: FsFileContent | null;
  readonly failure: ReadFailure | null;
}

const emptyOutput = z.object({});

const TEXT_FILE_COMMANDS = {
  reload: {
    input: z.object({}),
    output: emptyOutput,
    describe: '重新读这个文件',
    visibility: 'public',
    risk: 'read',
  },
  // 目标是外壳按这张卡的参数规范化过的，多了、少了、错了都是程序的毛病，拒；提示是发起方给的建议，发起方不知道最后
  // 由谁接，所以什么都收，不认识的忽略（设计 P87）。看文件的卡现在一项提示都不认
  reveal: {
    input: z.object({ target: fileTargetSchema.strict(), hints: jsonValueSchema }).strict(),
    output: emptyOutput,
    describe: '打开到这个文件时外壳调它：已经读完了就重新读一次，盘上改过的也能看到',
    visibility: 'internal',
    risk: 'read',
  },
} as const satisfies CommandSpecs;

/** 看文件的模型。 */
export type TextFileModel = typeof textFileModel;

async function readInto(ctx: Context, self: CommandContext<TextFileState>): Promise<void> {
  const { file } = self.getState();
  self.setState({ ...self.getState(), phase: 'loading', failure: null });
  // 刷新页面后页签比 host 先起来：等它连上再读，不先报「连不上」
  if (!(await untilHostOnline(ctx.hosts, file.hostId, self.signal))) {
    return;
  }
  try {
    const content = await ctx.fs.call('read', { hostId: file.hostId, path: file.path });
    self.setState({ ...self.getState(), phase: 'ready', content, failure: null });
  } catch (error) {
    self.setState({
      ...self.getState(),
      phase: 'failed',
      content: null,
      failure: failureOf(error),
    });
  }
}

/** 看文件：先只把文本照原样显示（需求 0074）；文件内容怎么显示以后另外设计。 */
export const textFileModel = defineModel({
  type: 'openatelier.files/text',
  params: fileTargetSchema,
  commands: TEXT_FILE_COMMANDS,
  identity: (state: TextFileState) => state.file,
  create(ctx: Context, params: FileTarget) {
    const initial: TextFileState = { file: params, phase: 'loading', content: null, failure: null };
    return {
      state: initial,
      start: (self: CommandContext<TextFileState>) => void readInto(ctx, self),
      commands: {
        reload: async (_input: unknown, self: CommandContext<TextFileState>) => {
          await readInto(ctx, self);
          return {};
        },
        // 刚开出来的页签外壳也会调它，那时还在读，不用再读一遍
        reveal: async (_input: unknown, self: CommandContext<TextFileState>) => {
          if (self.getState().phase !== 'loading') {
            await readInto(ctx, self);
          }
          return {};
        },
      },
    };
  },
});
