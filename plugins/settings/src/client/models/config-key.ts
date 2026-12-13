import { z, type Context } from '@openatelier/sdk';

/**
 * 拷贝配置项名（需求 0287）：一行设置悬停出的「{ }」、右键菜单里的「拷贝配置项名」都发它。剪贴板是页面的服务，在模型的上下文
 * 里拿；没有剪贴板（只测页面的）就不拷。各页的模型把它放进自己的命令里。
 */
export const COPY_CONFIG_KEY_COMMAND = {
  input: z.object({ key: z.string().min(1) }),
  output: z.void(),
  describe: '把一项设置在配置文件里的名字拷进剪贴板',
  visibility: 'internal',
  risk: 'read',
} as const;

/** {@link COPY_CONFIG_KEY_COMMAND} 的做法。 */
export function copyConfigKeyOf(ctx: Context): (input: { readonly key: string }) => Promise<void> {
  return async ({ key }) => {
    const clipboard = ctx.get('clipboard');
    if (clipboard !== undefined) {
      await clipboard.writeText(key);
    }
  };
}
