import type { EntryOf, ExtensionPointReader } from '@openatelier/sdk';
import type { PageServiceFacade } from '@openatelier/sdk/plugin-context';
import type { EchoContract } from '@openatelier/plugin-demo-service/shared';
import type { BadgesPoint } from '../../shared/index.ts';

/** 演示卡在 `apply` 里拿到、交给视图的两样：演示服务的回声门面、自己的徽章口子（徽章没有运行时部分）。 */
export interface DemoCardLinks {
  readonly echo: PageServiceFacade<EchoContract>;
  readonly badges: ExtensionPointReader<EntryOf<BadgesPoint>, unknown>;
}
