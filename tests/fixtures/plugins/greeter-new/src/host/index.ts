import type { HostPluginContext } from '@openatelier/sdk/plugin-context';
import type { GreetersPoint } from '@openatelier/plugin-demo-service/shared';

const GREETERS = 'openatelier.demo-service/greeters';
// 故意没写进清单 requires.services：验「没有声明就用」会被拒（设计第 13.4 节）
const UNDECLARED_SERVICE = 'openatelier.demo-service/echo';

/** 往回声的说法里插 whisper；说的时候试着用没声明的服务，把被拒的错误原样还回去。 */
export function apply(ctx: HostPluginContext): void {
  ctx.extensions.contribute<GreetersPoint>(GREETERS, {
    id: 'whisper',
    title: { 'zh-CN': '悄悄说', en: 'Whisper' },
    greet: () => {
      try {
        ctx.services.use(UNDECLARED_SERVICE);
        return '没被拒：没有声明的服务也用上了';
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
  });
}
