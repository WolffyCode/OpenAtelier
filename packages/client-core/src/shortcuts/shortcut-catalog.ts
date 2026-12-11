import {
  assertTypeId,
  resolveShortcut,
  resolveText,
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  type CatalogedShortcut,
  type GlobalShortcut,
  type KeyboardPlatform,
  type LocalizedText,
  type ShortcutCatalog,
  type ShortcutGroup,
  type ShortcutLayer,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import type { OverlayRegistryService } from '../overlays/overlay-service.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';
import type { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import type { ComponentRegistryService } from '../registries/component-registry.ts';

/** 快捷键从哪几张登记表来。 */
interface ShortcutSources {
  readonly components: ComponentRegistryService;
  readonly cardTypes: CardTypeRegistryService;
  readonly overlays: OverlayRegistryService;
  /** 插件身份表：记下哪个插件登记了哪个全局快捷键（需求 0106）。 */
  readonly pluginTable: PluginTable;
}

/** 按键分发要的一条全局快捷键：完整 id、默认键，按下时做什么；`run` 出错只记日志，不往外抛。 */
export interface GlobalShortcutBinding extends CatalogedShortcut {
  run(): void;
}

const SHELL_TITLE: LocalizedText = { 'zh-CN': '外壳', en: 'Shell' };
const PLATFORMS: readonly KeyboardPlatform[] = ['mac', 'other'];
// 插件登记的全局快捷键跟外壳的全局键在同一层（需求 0089）
const GLOBAL_LAYER: ShortcutLayer = 'global';
// 报错信息里写快捷键的名字用中文
const ERROR_LOCALE = 'zh-CN';

const SHELL_OWN_SHORTCUTS: readonly CatalogedShortcut[] = Object.entries(SHELL_SHORTCUTS).map(
  ([name, { title, keys, layer }]) => ({
    id: shortcutIdOf(SHELL_SHORTCUT_OWNER, name),
    title,
    keys,
    layer,
  }),
);

/**
 * 新登记的全局快捷键的默认键不能跟已有的全局键（外壳的、别人登记的）撞，也不能自己写重：在哪都能按的键，撞了就有一个永远按不到。
 * 两个系统都比，`Mod` 在哪个系统上撞了都不行。
 */
function assertKeysFree(shortcut: GlobalShortcut, taken: readonly CatalogedShortcut[]): void {
  for (const platform of PLATFORMS) {
    const own = shortcut.keys.map((key) => resolveShortcut(key, platform));
    const repeated = own.find((key, index) => own.indexOf(key) !== index);
    if (repeated !== undefined) {
      throw new Error(`全局快捷键 ${shortcut.id} 的默认键写重了：${repeated}`);
    }
    const holder = taken.find((each) =>
      each.keys.some((key) => own.includes(resolveShortcut(key, platform))),
    );
    if (holder !== undefined) {
      const clash = own.find((key) =>
        holder.keys.some((each) => resolveShortcut(each, platform) === key),
      );
      throw new Error(
        `全局快捷键 ${shortcut.id} 的默认键 ${clash ?? ''} 跟「${resolveText(holder.title, ERROR_LOCALE)}」撞了`,
      );
    }
  }
}

// 组件和弹层的声明里 id 是自己里面的，清单里都是完整 id；层由声明在哪定
function catalogedOf(
  owner: string,
  layer: ShortcutLayer,
  shortcuts: readonly Omit<CatalogedShortcut, 'layer'>[],
): readonly CatalogedShortcut[] {
  return shortcuts.map(({ id, title, keys }) => ({
    id: shortcutIdOf(owner, id),
    title,
    keys,
    layer,
  }));
}

/**
 * 快捷键清单 `ctx.shortcuts` 的实现（需求 0048）：外壳的声明加上组件、弹层两张登记表，变了就重算；插件登记的全局快捷键
 * 归在外壳那一组（需求 0089）。
 */
export class ShortcutCatalogService extends Service implements ShortcutCatalog {
  private readonly sources: ShortcutSources;
  private readonly changes = createChangeNotifier();
  /** 完整 id → 登记的全局快捷键，按登记先后。 */
  private readonly globals = new Map<string, GlobalShortcut>();
  // 记全局快捷键出错的日志：建这个服务的上下文，不是调 register 的那个插件（它可能已经卸掉了）
  private readonly home: Context;
  private listCache: readonly ShortcutGroup[] | undefined;

  constructor(ctx: Context, sources: ShortcutSources) {
    super(ctx, 'shortcuts');
    this.sources = sources;
    this.home = ctx;
    const handleChange = (): void => this.handleChange();
    sources.components.subscribe(handleChange);
    // 组件没起名字时这一组用卡片类型的名字
    sources.cardTypes.subscribe(handleChange);
    sources.overlays.subscribeRegistrations(handleChange);
  }

  register(shortcut: GlobalShortcut): () => Promise<void> {
    return this.ctx.effect(() => {
      assertTypeId(shortcut.id, '全局快捷键');
      const id = shortcutIdOf(SHELL_SHORTCUT_OWNER, shortcut.id);
      if (this.globals.has(id)) {
        throw new Error(`全局快捷键 ${shortcut.id} 已经登记过了`);
      }
      assertKeysFree(shortcut, this.shellShortcuts());
      const forget = this.sources.pluginTable.note(this.ctx.fiber, 'shortcuts', shortcut.id);
      this.globals.set(id, shortcut);
      this.handleChange();
      return () => {
        this.globals.delete(id);
        forget();
        this.handleChange();
      };
    }, `ctx.shortcuts.register(${shortcut.id})`);
  }

  /** 按键分发用：插件登记的全局快捷键，按登记先后。 */
  globalShortcuts(): readonly GlobalShortcutBinding[] {
    return [...this.globals].map(([id, shortcut]) => ({
      id,
      title: shortcut.title,
      keys: shortcut.keys,
      layer: GLOBAL_LAYER,
      run: () => this.runLogged(shortcut),
    }));
  }

  list(): readonly ShortcutGroup[] {
    this.listCache ??= [
      {
        owner: SHELL_SHORTCUT_OWNER,
        title: SHELL_TITLE,
        source: 'shell',
        shortcuts: this.shellShortcuts(),
      },
      ...[...this.componentGroups(), ...this.overlayGroups()]
        .filter((group) => group.shortcuts.length > 0)
        .toSorted((first, second) => first.owner.localeCompare(second.owner)),
    ];
    return this.listCache;
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private handleChange(): void {
    this.listCache = undefined;
    this.changes.notify();
  }

  private shellShortcuts(): readonly CatalogedShortcut[] {
    const registered = [...this.globals].map(([id, { title, keys }]) => ({
      id,
      title,
      keys,
      layer: GLOBAL_LAYER,
    }));
    return [...SHELL_OWN_SHORTCUTS, ...registered];
  }

  // 插件的错不该打断按键分发，也不该弹给用户看：要提示用户的由插件自己提示
  private runLogged(shortcut: GlobalShortcut): void {
    const logFailure = (error: unknown): void =>
      this.home.logger('shortcuts').error(`全局快捷键 ${shortcut.id} 出错了`, error);
    try {
      Promise.resolve(shortcut.run()).catch(logFailure);
    } catch (error) {
      logFailure(error);
    }
  }

  private componentGroups(): ShortcutGroup[] {
    const { components, cardTypes } = this.sources;
    return components.list().map(({ id, name, shortcuts }) => ({
      owner: id,
      title: name ?? cardTypes.findByComponent(id)?.title ?? id,
      source: 'component',
      shortcuts: catalogedOf(id, 'content', shortcuts),
    }));
  }

  private overlayGroups(): ShortcutGroup[] {
    return this.sources.overlays.list().map(({ id, name, shortcuts }) => ({
      owner: id,
      title: name ?? id,
      source: 'overlay',
      shortcuts: catalogedOf(id, 'popup', shortcuts),
    }));
  }
}
