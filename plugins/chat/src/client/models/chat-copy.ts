import {
  clipboardFailureOf,
  RemoteError,
  z,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
} from '@openatelier/sdk';
import type { ChatState } from './chat.ts';

/** 写剪贴板失败的三种原因，界面按它写字典里的那句。 */
const clipboardFailureSchema = z.enum(['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL']);

/** 拷贝：每轮底下的「拷贝」、渲染器交来的拷贝（消息、错误、文件位置）都走它。 */
export const COPY_COMMANDS = {
  copyText: {
    input: z.object({ text: z.string() }),
    output: z.object({ failure: clipboardFailureSchema.nullable() }),
    describe:
      '把交来的字写进系统剪贴板；系统不让写（没有剪贴板、浏览器拒绝、其他错误）时回失败码，由界面提示',
    visibility: 'internal',
    // 只写系统剪贴板、不改应用里的东西，只读窗口里也能拷
    risk: 'read',
    userGestureOnly: true,
  },
} as const satisfies CommandSpecs;

/**
 * 拷贝的实现（需求 0124）。写入是第一个 `await`，赶在点击带来的用户激活还在时；失败不进状态、交回界面，跟别的命令
 * 失败一样在下一次操作时清掉。
 */
export function copyCommands(
  ctx: Context,
): CommandImplementations<ChatState, typeof COPY_COMMANDS> {
  return {
    copyText: async ({ text }) => {
      try {
        await ctx.clipboard.writeText(text);
      } catch (error) {
        if (!(error instanceof RemoteError)) {
          throw error;
        }
        return { failure: clipboardFailureOf(error) };
      }
      return { failure: null };
    },
  };
}
