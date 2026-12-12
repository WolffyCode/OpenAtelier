// 〔服务〕层测装、更新、卸载用（需求 0254）：像「界面插件」页签那样订 `list`、`confirmCards` 两个话题，把增量接成现在的整份，
// 等到想看的样子出现。
import {
  confirmCardChangesSchema,
  confirmCardSchema,
  pluginListChangesSchema,
  pluginListSchema,
  pluginsContract,
  wireName,
  type ConfirmCard,
  type MarketPlugin,
  type PluginList,
} from '@openatelier/protocol';
import type { HostFrame } from '@openatelier/protocol';
import type { ProtocolClient } from '@openatelier/testkit/node';
import { z } from 'zod';
import { callOk, openSubscription } from './protocol-session.ts';

const LIST_TOPIC = wireName(pluginsContract, 'list');
const CARDS_TOPIC = wireName(pluginsContract, 'confirmCards');
const cardListSchema = z.array(confirmCardSchema);

type SubscriptionEvent = Extract<HostFrame, { t: 'sub.event' }>;

/** 订着的插件列表和确认卡。 */
export interface PluginWatch {
  /** 现在的插件列表。 */
  list(): PluginList;
  /** 列表里这个插件；没有是 undefined。 */
  plugin(id: string): MarketPlugin | undefined;
  /** 现在等着确认的卡。 */
  cards(): readonly ConfirmCard[];
  /** 一直收增量，直到 `read` 回的不是 undefined，回它。 */
  until<T>(read: () => T | undefined): Promise<T>;
}

function applyListChanges(list: PluginList, data: unknown): PluginList {
  const changes = pluginListChangesSchema.parse(data);
  const changed = new Map(changes.changed.map((plugin) => [plugin.id, plugin]));
  const kept = list.plugins
    .filter(({ id }) => !changes.removed.includes(id))
    .map((plugin) => changed.get(plugin.id) ?? plugin);
  const added = changes.changed.filter(
    ({ id }) => !list.plugins.some((plugin) => plugin.id === id),
  );
  return {
    ...list,
    app: changes.app ?? list.app,
    index: changes.index ?? list.index,
    notices: changes.notices ?? list.notices,
    plugins: [...kept, ...added],
  };
}

function applyCardChanges(cards: readonly ConfirmCard[], data: unknown): ConfirmCard[] {
  const changes = confirmCardChangesSchema.parse(data);
  const changed = new Set(changes.changed.map(({ id }) => id));
  return [
    ...cards.filter(({ id }) => !changes.removed.includes(id) && !changed.has(id)),
    ...changes.changed,
  ];
}

/** 订上 `list`、`confirmCards`。 */
export async function watchPlugins(client: ProtocolClient): Promise<PluginWatch> {
  const listOpen = await openSubscription(client, { topic: LIST_TOPIC });
  const cardsOpen = await openSubscription(client, { topic: CARDS_TOPIC });
  let list = pluginListSchema.parse(listOpen.data);
  let cards = cardListSchema.parse(cardsOpen.data);
  const isOurs = (frame: HostFrame): frame is SubscriptionEvent =>
    frame.t === 'sub.event' && (frame.id === listOpen.id || frame.id === cardsOpen.id);
  return {
    list: () => list,
    plugin: (id) => list.plugins.find((plugin) => plugin.id === id),
    cards: () => cards,
    async until(read) {
      for (;;) {
        const found = read();
        if (found !== undefined) {
          return found;
        }
        const event = await client.next(isOurs);
        if (event.id === listOpen.id) {
          list = applyListChanges(list, event.data);
        } else {
          cards = applyCardChanges(cards, event.data);
        }
      }
    },
  };
}

/** 调 `openatelier.shell/plugins` 的一个方法，回出参；失败抛。 */
export function callPlugins(
  client: ProtocolClient,
  method: keyof typeof pluginsContract.methods,
  input: unknown,
): Promise<unknown> {
  return callOk(client, wireName(pluginsContract, method), input);
}

const operationSchema = z.object({ operationId: z.string() });

/** 换上了这一版、操作也结束了（给 {@link PluginWatch.until}）。 */
export function settled(watch: PluginWatch, id: string, version: string): true | undefined {
  const plugin = watch.plugin(id);
  return plugin?.version === version && plugin.operation === undefined ? true : undefined;
}

/** 点「装」「更新」「导入」……：等它马上回的操作 id。 */
export async function operationIdOf(operation: Promise<unknown>): Promise<string> {
  return operationSchema.parse(await operation).operationId;
}

/** 点「装」「更新」「导入」……：马上回操作 id，再等这个操作出的卡。 */
export async function cardFor(
  watch: PluginWatch,
  operation: Promise<unknown>,
): Promise<ConfirmCard> {
  const operationId = await operationIdOf(operation);
  return watch.until(() => watch.cards().find((card) => card.operationId === operationId));
}
