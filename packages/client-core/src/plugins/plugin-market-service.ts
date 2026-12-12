import {
  pluginsContract,
  RemoteError,
  type ConfirmCard,
  type HostId,
  type PluginList,
  type PluginListChanges,
  type RpcInput,
  type RpcOutput,
} from '@openatelier/protocol';
import type { TopicHandle, WithHost } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';

/** `openatelier.shell/plugins` 的方法里，页签用的（不含只给页面内核的 `activate`、`reportPageStart`）。 */
export type PluginMarketMethod = Exclude<
  keyof typeof pluginsContract.methods,
  'activate' | 'reportPageStart'
>;

type Methods = typeof pluginsContract.methods;

/**
 * 页面这一侧看到的本机 host 的插件市场：`hostId` 是跟着的那台（还没连上是 null），`list` 是插件列表（还没收到开场是
 * undefined），`cards` 是等确认的确认卡。
 */
export interface PluginMarketView {
  readonly hostId: HostId | null;
  readonly list: PluginList | undefined;
  readonly cards: readonly ConfirmCard[];
}

/** 还没连上本机 host 时的插件市场：没有列表、没有确认卡（没有插件市场的上下文也当它）。 */
export const PLUGIN_MARKET_NOT_CONNECTED: PluginMarketView = {
  hostId: null,
  list: undefined,
  cards: [],
};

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
   * 调 `input.hostId` 那台 host 上的一个方法（现在只有本机，取 {@link PluginMarketView.hostId}）。
   * @throws {@link RemoteError}：还没连上（`UNAVAILABLE`）；要亲手点的方法不在点击、按键里（`PERMISSION_DENIED`）；host 回的错误
   */
  async call<Name extends PluginMarketMethod>(
    method: Name,
    input: WithHost<RpcInput<Methods[Name]>>,
  ): Promise<RpcOutput<Methods[Name]>> {
    const spec: { readonly requiresGesture?: true } = pluginsContract.methods[method];
    if (spec.requiresGesture === true && !this.isUserGesture()) {
      throw new RemoteError({
        code: 'PERMISSION_DENIED',
        message: `${pluginsContract.name}.${method} 要在你亲手点的时候才能调`,
      });
    }
    const hosts = this.home.get('hosts');
    if (hosts === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台，管不了插件' });
    }
    return hosts.proxy(pluginsContract).call(method, input);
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
