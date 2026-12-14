import type { EntryOf, ExtensionPointReader } from '@openatelier/sdk';
import type { PageServiceFacade } from '@openatelier/sdk';
import type { EchoContract } from '@openatelier/plugin-test-echo/shared';
import type { BadgesPoint } from '../../shared/index.ts';

/** 回声卡在 `apply` 里拿到、交给视图的两样：回声服务的回声门面、自己的徽章口子（徽章没有运行时部分）。 */
export interface EchoCardLinks {
  readonly echo: PageServiceFacade<EchoContract>;
  readonly badges: ExtensionPointReader<EntryOf<BadgesPoint>, unknown>;
}
