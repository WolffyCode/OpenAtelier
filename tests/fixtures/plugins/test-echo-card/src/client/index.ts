import type { PagePluginContext } from '@openatelier/sdk';
import type { EchoContract } from '@openatelier/plugin-test-echo/shared';
import { badgesPoint, type BadgesPoint } from '../shared/index.ts';
import { echoCardComponentOf, echoCardType } from './components.ts';

// 只 import type 回声服务的契约，名字照写：别的插件的代码运行时只经服务中介拿
const ECHO_SERVICE = 'openatelier.test-echo/echo';

/** 登记回声卡的组件和卡片种类，往自己的徽章口子里插「点」（设计第 13.2 节）。 */
export function apply(ctx: PagePluginContext): void {
  const links = {
    echo: ctx.services.use<EchoContract>(ECHO_SERVICE),
    badges: ctx.extensions.read<BadgesPoint>(badgesPoint.name),
  };
  ctx.components.register(echoCardComponentOf(links));
  ctx.cardTypes.register(echoCardType);
  ctx.extensions.contribute<BadgesPoint>(badgesPoint.name, { id: 'dot', label: '点' });
}
