import {
  pluginsContract,
  RemoteError,
  type ConfirmCard,
  type PluginId,
  type PluginList,
  type PluginListChanges,
  type RpcInput,
  type RpcOutput,
} from '@openatelier/protocol';
import {
  PLUGIN_MARKET_NOT_CONNECTED,
  type PluginMarketMethod,
  type PluginMarketView,
  type TopicHandle,
  type WithHost,
  createChangeNotifier,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { requireGestureIfAsked } from './gesture-rule.ts';

const CONFIRM_METHOD = 'confirm';
const CONFIRM_INPUT = pluginsContract.methods.confirm.input;

type Methods = typeof pluginsContract.methods;

// cordis 的服务表：壳子自己的，插件的 ctx 上没有
declare module 'cordis' {
  interface Context {
    pluginMarket: PluginMarketService;
  }
}

/** 插件列表的增量合进手里的整份：`changed` 按 `id` 换掉（新的接在后面），`removed` 去掉，`app`、`index`、`notices` 整个换。 */
function withListChanges(list: PluginList, changes: PluginListChanges): PluginList {
  const changed = new Map(changes.changed.map((plugin) => [plugin.id, plugin]));
  const removed = new Set(changes.removed);
  const kept = list.plugins
    .filter(({ id }) => !removed.has(id))
    .map((plugin) => changed.get(plugin.id) ?? plugin);
  const known = new Set(list.plugins.map(({ id }) => id));
  const added = changes.changed.filter(({ id }) => !known.has(id));
  return {
    ...list,
    ...(changes.app === undefined ? {} : { app: changes.app }),
    ...(changes.index === undefined ? {} : { index: changes.index }),
    ...(changes.notices === undefined ? {} : { notices: changes.notices }),
    plugins: [...kept, ...added],
  };
}

function withCardChanges(
  cards: readonly ConfirmCard[],
  changes: { readonly changed: readonly ConfirmCard[]; readonly removed: readonly string[] },
): ConfirmCard[] {
  const changed = new Map(changes.changed.map((card) => [card.id, card]));
  const gone = new Set([...changes.removed, ...changed.keys()]);
  return [...cards.filter(({ id }) => !gone.has(id)), ...changes.changed];
}

/**
 * 本机 host 的插件市场（需求 0257）：跟着本机 host 订 `openatelier.shell/plugins` 的 `list` 和 `confirmCards`，交出此刻的样子；
 * 「界面插件」页签、它的角标、画布上的占位都看这一份，一个窗口只订一份。方法经 {@link PluginMarketService.call} 发给本机 host：
 * 带上 `hostId`，契约写了 `requiresGesture` 的不在你亲手点的那一下里就不发（跟页面内核的门面一样）。
 */
export class PluginMarketService extends Service {
  private readonly changes = createChangeNotifier();
  // 建它的那个上下文：别处经自己的 ctx 拿到这个服务时，cordis 给的 this.ctx 是调用方的，那里不一定有 hosts
  private readonly home: Context;
  private readonly isUserGesture: () => boolean;
  private view: PluginMarketView = PLUGIN_MARKET_NOT_CONNECTED;
  private handles: readonly TopicHandle[] = [];
  // 这个窗口里经设置确认过要换的界面系统插件（需求 0269）：host 换好、注册表换了代时，这个窗口自己重新载入界面
  private readonly uiChangesConfirmedHere = new Set<PluginId>();

  constructor(ctx: Context, options: { readonly isUserGesture: () => boolean }) {
    super(ctx, 'pluginMarket');
    this.home = ctx;
    this.isUserGesture = options.isUserGesture;
    ctx.inject(['hosts'], (scope) => {
      const follow = (): void => this.follow(scope);
      scope.effect(() => {
        const stopWatching = scope.hosts.subscribe(follow);
        follow();
        return () => {
          stopWatching();
          this.unfollow();
        };
      }, 'pluginMarket.follow');
    });
  }

  /** 此刻的样子；没变时是同一个对象。 */
  current(): PluginMarketView {
    return this.view;
  }

  /** 变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /**
   * 调 `input.hostId` 那台 host 上的一个方法（现在只有本机，取 {@link PluginMarketView.hostId}）。`shouldReloadUiHere`：这次确认的
   * 卡上有界面系统插件时，换好以后这个窗口自己重新载入界面（需求 0269；设置里确认的是，安全模式页自己数改了几处、不算）。
   * @throws {@link RemoteError}：还没连上（`UNAVAILABLE`）；要亲手点的方法不在点击、按键里（`PERMISSION_DENIED`）；host 回的错误
   */
  async call<Name extends PluginMarketMethod>(
    method: Name,
    input: WithHost<RpcInput<Methods[Name]>>,
    options: { readonly shouldReloadUiHere: boolean } = { shouldReloadUiHere: false },
  ): Promise<RpcOutput<Methods[Name]>> {
    const spec: { readonly requiresGesture?: true } = pluginsContract.methods[method];
    requireGestureIfAsked(`${pluginsContract.name}.${method}`, spec, this.isUserGesture);
    const hosts = this.home.get('hosts');
    if (hosts === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台，管不了插件' });
    }
    // 发出去之前就记下：host 换好推来的注册表可能比确认的回答先到
    const uiPlugins = options.shouldReloadUiHere ? this.uiPluginsConfirmedBy(method, input) : [];
    uiPlugins.forEach((id) => this.uiChangesConfirmedHere.add(id));
    try {
      return await hosts.proxy(pluginsContract).call(method, input);
    } catch (error) {
      uiPlugins.forEach((id) => this.uiChangesConfirmedHere.delete(id));
      throw error;
    }
  }

  /** 这个界面系统插件是不是在这个窗口里经设置确认换的（需求 0269）：是的话换好了这个窗口自己重新载入界面。 */
  isUiChangeConfirmedHere(id: PluginId): boolean {
    return this.uiChangesConfirmedHere.has(id);
  }

  // 确认一张卡时，卡上勾着的界面系统插件
  private uiPluginsConfirmedBy(method: PluginMarketMethod, input: unknown): PluginId[] {
    const confirming = CONFIRM_INPUT.safeParse(input);
    if (method !== CONFIRM_METHOD || !confirming.success) {
      return [];
    }
    const { cardId, unchecked } = confirming.data;
    const card = this.view.cards.find(({ id }) => id === cardId);
    return (card?.items ?? [])
      .map(({ plugin }) => plugin)
      .filter((plugin) => plugin.role !== undefined && !unchecked.includes(plugin.id))
      .map(({ id }) => id);
  }

  private follow(scope: Context): void {
    const hostId = scope.hosts.local()?.hostId ?? null;
    if (hostId === this.view.hostId) {
      return;
    }
    this.unfollow();
    this.publish({ ...PLUGIN_MARKET_NOT_CONNECTED, hostId });
    if (hostId === null) {
      return;
    }
    const proxy = scope.hosts.proxy(pluginsContract);
    this.handles = [
      proxy.watch(
        'list',
        { hostId },
        {
          onOpening: ({ data }) => this.publish({ ...this.view, list: data }),
          onEvent: (changes) => {
            const { list } = this.view;
            if (list !== undefined) {
              this.publish({ ...this.view, list: withListChanges(list, changes) });
            }
          },
        },
      ),
      proxy.watch(
        'confirmCards',
        { hostId },
        {
          onOpening: ({ data }) => this.publish({ ...this.view, cards: data }),
          onEvent: (changes) =>
            this.publish({ ...this.view, cards: withCardChanges(this.view.cards, changes) }),
        },
      ),
    ];
  }

  private unfollow(): void {
    for (const handle of this.handles) {
      handle.close();
    }
    this.handles = [];
    if (this.view !== PLUGIN_MARKET_NOT_CONNECTED) {
      this.publish(PLUGIN_MARKET_NOT_CONNECTED);
    }
  }

  private publish(view: PluginMarketView): void {
    this.view = view;
    this.changes.notify();
  }
}
