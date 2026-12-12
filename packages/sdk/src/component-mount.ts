// 往内核组件宿主上挂一份内容（需求 0273、0269）：模型由内核按 id 建、管一生，挂的一方只管位置、露没露着、什么时候撤。
// 画布的页签、设置里的卡都这样挂。不带 DOM，内核和系统插件用同一份
import type { JsonValue } from '@openatelier/protocol';
import type { CardId, TabId } from './ids.ts';
import type { FocusResult, OpenLocation, OpenRequest, OpenResult } from './open.ts';

/**
 * 宿主回调（需求 0264）：挂组件的一方交给内核的，组件发出的请求交回给它。现在只有打开，关自己、改标题这几样等第一个用到的
 * 组件再加。
 */
export interface ComponentHostCallbacks {
  /** 组件的 `ctx.open`：画布上交给打开路由，设置里在右边开下一张。 */
  readonly open: {
    request(request: OpenRequest): Promise<OpenResult>;
    locate(kind: string, target: JsonValue): OpenLocation[];
    focus(cardId: CardId, tabId: TabId): Promise<FocusResult>;
  };
}

/** 挂一份内容要给的。 */
export interface ComponentMountInput {
  /** 这份内容的 id：画布上是页签 id，设置里是卡的内容 id；一个 id 同时只能挂一份。 */
  readonly tabId: TabId;
  readonly componentId: string;
  readonly params: JsonValue;
  readonly host: ComponentHostCallbacks;
}

/** 怎么撤：`closed` 是关掉了，有存储的等存储写完再销毁模型；`reload` 是整个重读，直接销毁，没写的不写。 */
export type ComponentRelease = 'closed' | 'reload';

/**
 * 挂上的一份内容：挂的一方只管露没露着和撤掉。按 id 读内容、等建好、重试在组件宿主上：打开路由、内容区的「重试」按 id 找，
 * 不经挂的一方。
 */
export interface MountedComponent {
  /** 露着的模型恢复，没露着的暂停；模型还没建好时记下，建好了照着办。 */
  setActive(isActive: boolean): void;
  release(how: ComponentRelease): void;
}
