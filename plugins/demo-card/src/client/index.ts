import type { PagePluginContext } from '@openatelier/sdk/plugin-context';
import type { EchoContract } from '@openatelier/plugin-demo-service/shared';
import { badgesPoint, type BadgesPoint } from '../shared/index.ts';
import { demoCardComponentOf, demoCardType } from './components.ts';

// 只 import type 演示服务的契约，名字照写：别的插件的代码运行时只经服务中介拿
const ECHO_SERVICE = 'openatelier.demo-service/echo';

/** 登记演示卡的组件和卡片种类，往自己的徽章口子里插「点」（设计第 13.2 节）。 */
export function apply(ctx: PagePluginContext): void {
  const links = {
    echo: ctx.services.use<EchoContract>(ECHO_SERVICE),
    badges: ctx.extensions.read<BadgesPoint>(badgesPoint.name),
  };
  ctx.components.register(demoCardComponentOf(links));
  ctx.cardTypes.register(demoCardType);
  ctx.extensions.contribute<BadgesPoint>(badgesPoint.name, { id: 'dot', label: '点' });
}
