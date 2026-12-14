// 内核页面侧服务里接口不带 DOM、React 类型的那几个（需求 0263、0264、0273）：避让区、通知、设置入口、存储状况、窗口。
// 模型也要用（按不带 DOM 的 core 编），所以接口和契约放 sdk；读它们的 React 钩子在 ui（需求 0269）
import {
  shellAvoidRules,
  shellNotificationsRules,
  shellSettingsEntryRules,
  shellStorageRules,
  shellWindowRules,
  type HostId,
} from '@openatelier/protocol';
import { pageContractOf } from './page-contract.ts';
import { NO_INSETS, type Insets, type PixelRect, type WindowEdge } from './window-geometry.ts';

/**
 * 贴着窗口边的那一条此刻占的那块（需求 0263、0264）：它自己登记，提示、顶上提示、放大的卡、从那一条弹出的东西按它让开、
 * 按它摆。内核只认「占了哪块、贴哪条边」，不认是谁占的。
 */
export interface AvoidArea {
  /** 此刻在屏幕上的框（视口坐标）：藏成圆点时是圆点的框；没有那一条时是 `null`。 */
  readonly box: PixelRect | null;
  /** 贴着哪条边：从它弹出的东西从这一侧长出来。 */
  readonly edge: WindowEdge;
  /** 藏成了一个圆点（⌘\，需求 0195）：小地图、边缘提示跟着藏起来。 */
  readonly isHidden: boolean;
  /** 放大的卡、开着的设置页要让开的那一条；藏成圆点时不让。 */
  readonly insets: Insets;
}

/** 没有谁登记时：什么都不让，提示照常摆。 */
export const NO_AVOID_AREA: AvoidArea = {
  box: null,
  edge: 'bottom',
  isHidden: false,
  insets: NO_INSETS,
};

/** 内核的避让区服务 `openatelier.shell/avoid`（需求 0264）。 */
export interface AvoidApi {
  /** 登记自己此刻占的那块；只给出变了的几项。 */
  report(update: Partial<AvoidArea>): void;
  /** 此刻占着的那块；没有谁登记过是 {@link NO_AVOID_AREA}。 */
  current(): AvoidArea;
  /** 变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 避让区服务的契约。 */
export const avoidContract = pageContractOf<AvoidApi>(shellAvoidRules);

/**
 * 内核的通知和报错 `openatelier.shell/notifications`（需求 0273）。写成函数属性而不是方法：使用方常把它们单独取出来交下去，
 * 方法签名会被当成要绑 this。
 */
export interface NotificationsApi {
  /** 界面上发的一个操作没成功：底部提示「操作没成功：原因」，不往外抛。 */
  readonly reportFailure: (error: unknown) => void;
  /** 界面上出的错（视图渲染出错、组件的回调出错）记进日志，用户看不到。 */
  readonly reportError: (message: string, error: unknown) => void;
}

/** 通知和报错的契约。 */
export const notificationsContract = pageContractOf<NotificationsApi>(shellNotificationsRules);

/** 齿轮上的小点：有数字的是普通的点，出问题的是红点（需求 0235）；没有是 `null`。 */
export type SettingsEntryBadge = 'count' | 'alert' | null;

/**
 * 从别处打开设置到哪（需求 0270）：写「去哪」，不写设置的页 id——内核、工作台不认识具体插件。`hostId` 是对着哪台主机，不写是本机。
 * - `about`：「系统 › 关于」，软件更新在这里（需求 0288，应用菜单的「检查更新…」）。
 * - `plugins`：「主机 › 界面插件」那一页（画布上「去装插件」）。
 * - `plugin`：这个插件在「界面插件」里的详情（占位的「看详情」）；`install` 时在这一下里发「装」，再开到它的详情和确认那一步，
 *   真装要在设置的确认卡上亲手点（画布上「需要插件」的「安装」）。
 */
export type SettingsEntryDestination =
  | { readonly to: 'about' }
  | { readonly to: 'plugins'; readonly hostId?: HostId | undefined }
  | {
      readonly to: 'plugin';
      readonly pluginId: string;
      readonly install?: boolean | undefined;
      readonly hostId?: HostId | undefined;
    };

/**
 * 设置入口 `openatelier.shell/settings-entry`（需求 0263、0264）：角色契约，谁当设置谁提供。画布、浮岛、按键分发只经它找设置，
 * 不 import 设置的代码。
 */
export interface SettingsEntryApi {
  /** 设置面板此刻开着没有。 */
  isOpen(): boolean;
  /** 开没开变了时通知。 */
  subscribe(listener: () => void): () => void;
  /** 开着就关、关着就开；`isFromKeyboard` 是用键盘开的，光标放进搜索框（需求 0048）。 */
  toggle(options?: { readonly isFromKeyboard?: boolean }): void;
  close(): void;
  badge(): SettingsEntryBadge;
  subscribeBadge(listener: () => void): () => void;
  /**
   * 打开设置到某处（需求 0270），见 {@link SettingsEntryDestination}。
   * @throws {@link RemoteError}（Promise 失败）：带 `install` 时没有插件市场、还没连上本机的后台（`UNAVAILABLE`）；host 回的错
   */
  open(destination: SettingsEntryDestination): Promise<void>;
  /**
   * 齿轮此刻在哪（视口坐标；浮岛收成圆点时是圆点；没有浮岛是 `null`）：面板从它长出来、缩回它里面（需求 0269）。浮岛在提供方
   * 在线时报，提供方来了再报一次。过渡用：0294 齿轮变成设置自己的按钮以后删。
   */
  reportAnchor(box: PixelRect | null): void;
}

/** 设置入口的契约。 */
export const settingsEntryContract = pageContractOf<SettingsEntryApi>(shellSettingsEntryRules);

/**
 * 内核的客户端存储 `openatelier.shell/storage`（需求 0273）：这一份只开存储此刻的状况。页签上的小提示是画布的改动追踪算的，
 * 跟着画布那一半走（需求 0281）。
 */
export interface StorageApi {
  /** 此刻是不是只读（别的窗口在编辑、存储打不开）。 */
  isReadOnly(): boolean;
  /** 只读变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 客户端存储的契约。 */
export const storageContract = pageContractOf<StorageApi>(shellStorageRules);

/** 内核的窗口 `openatelier.shell/window`（需求 0273）：这一份只开系统的红绿灯那一条。 */
export interface WindowApi {
  /** 顶上红绿灯那一条此刻多高：Mac 客户端不全屏时有，全屏、浏览器页面里是 0。 */
  controlsBand(): number;
  /** 红绿灯露没露着变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 窗口的契约。 */
export const windowContract = pageContractOf<WindowApi>(shellWindowRules);
