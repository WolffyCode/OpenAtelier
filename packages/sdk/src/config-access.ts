import { isPluginId, RemoteError } from '@openatelier/protocol';
import type { PluginCaller } from './plugin-api.ts';

/**
 * 两端共用的配置访问规则：插件只读写自己的一类；核心分类全部能读，仅 system 能写。核心调用没有插件身份，不限制。
 * @throws `RemoteError(PERMISSION_DENIED)`：调用方不能执行该读写时。
 */
export function assertConfigAccess(
  category: string,
  operation: 'read' | 'write',
  owner: PluginCaller | undefined,
): void {
  if (owner === undefined) {
    return;
  }
  const isAllowed = isPluginId(category)
    ? category === owner.id
    : operation === 'read' || owner.kind === 'system';
  if (!isAllowed) {
    throw new RemoteError({
      code: 'PERMISSION_DENIED',
      message: `插件 ${owner.id} 不能${operation === 'read' ? '读取' : '修改'}配置分类 ${category}`,
    });
  }
}
