import type { PagePluginContext } from '@openatelier/sdk';
import type { BadgesPoint } from '@openatelier/plugin-test-echo-card/shared';

/** 往「回声卡上的徽章」里插一个；口子只收系统插件和官方插件，导入时就该被拒（设计第 13.4 节）。 */
export function apply(ctx: PagePluginContext): void {
  ctx.extensions.contribute<BadgesPoint>('openatelier.test-echo-card/badges', {
    id: 'tester',
    label: '测',
  });
}
