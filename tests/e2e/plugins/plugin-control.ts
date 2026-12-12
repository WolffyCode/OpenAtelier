// 端到端里像「界面插件」页签那样经 host 的 openatelier.shell/plugins 管插件（需求 0255、0260）：检查、装、更新、卸载出确认卡，确认；
// 启用、停用。
// 结果只从页面上看（宫格、页签），这里不跟插件列表
import {
  confirmCardChangesSchema,
  confirmCardSchema,
  pluginsContract,
  wireName,
  type ConfirmCard,
} from '@openatelier/protocol';
import { connectProtocolClient, frameOf, type HostProcess } from '@openatelier/testkit/node';
import { z } from '@openatelier/sdk';

const CARDS_TOPIC = wireName(pluginsContract, 'confirmCards');
const CARDS_SUBSCRIPTION = 'sub-confirm-cards';
const operationSchema = z.object({ operationId: z.string() });

type PluginMethod = keyof typeof pluginsContract.methods;

/** 连着 host、订着确认卡的一个管插件的客户端。 */
export interface PluginControl {
  /** 调一个方法，回出参。 @throws host 回错时 */
  call(method: PluginMethod, input: unknown): Promise<unknown>;
  /** 装、更新这几个插件：等这次操作出的确认卡，全勾着确认。 */
  confirmed(method: 'install' | 'update', ids: readonly string[]): Promise<void>;
  /** 卸载这个插件：等卸载的确认卡，确认（设置和数据不进废纸篓）。 */
  uninstalled(id: string): Promise<void>;
  close(): void;
}

/** 连上这台 host、订上确认卡。用完 `close`。 */
export async function openPluginControl(host: HostProcess): Promise<PluginControl> {
  const client = await connectProtocolClient(host.url);
  await client.hello(host.credential);
  client.send({ t: 'sub', id: CARDS_SUBSCRIPTION, topic: CARDS_TOPIC, args: {} });
  const opened = await client.next(frameOf('sub.open', CARDS_SUBSCRIPTION));
  let cards: ConfirmCard[] = z.array(confirmCardSchema).parse(opened.data);
  let requestCount = 0;
  const call = async (method: PluginMethod, input: unknown): Promise<unknown> => {
    requestCount += 1;
    const id = `req-${String(requestCount)}`;
    client.send({ t: 'req', id, method: wireName(pluginsContract, method), input });
    const { result } = await client.next(frameOf('res', id));
    if (!result.ok) {
      throw new Error(`${method} 失败：${JSON.stringify(result.error)}`);
    }
    return result.output;
  };
  // 一直收确认卡的增量，直到这次操作的卡出来
  const cardOf = async (operationId: string): Promise<ConfirmCard> => {
    for (;;) {
      const found = cards.find((card) => card.operationId === operationId);
      if (found !== undefined) {
        return found;
      }
      const event = await client.next(frameOf('sub.event', CARDS_SUBSCRIPTION));
      const { changed, removed } = confirmCardChangesSchema.parse(event.data);
      const changedIds = new Set(changed.map(({ id }) => id));
      cards = [
        ...cards.filter(({ id }) => !removed.includes(id) && !changedIds.has(id)),
        ...changed,
      ];
    }
  };
  return {
    call,
    async confirmed(method, ids) {
      await call('check', {});
      const { operationId } = operationSchema.parse(await call(method, { ids }));
      const card = await cardOf(operationId);
      await call('confirm', { cardId: card.id, unchecked: [] });
    },
    async uninstalled(id) {
      const { operationId } = operationSchema.parse(await call('uninstall', { id }));
      const card = await cardOf(operationId);
      await call('confirm', { cardId: card.id, unchecked: [], shouldTrashData: false });
    },
    close: () => client.close(),
  };
}
