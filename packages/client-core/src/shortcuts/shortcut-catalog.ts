import {
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  type CatalogedShortcut,
  type LocalizedText,
  type ShortcutCatalog,
  type ShortcutGroup,
  type ShortcutLayer,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import type { OverlayRegistryService } from '../overlays/overlay-service.ts';
import type { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import type { ComponentRegistryService } from '../registries/component-registry.ts';

/** 快捷键从哪几张登记表来。 */
interface ShortcutSources {
  readonly components: ComponentRegistryService;
  readonly cardTypes: CardTypeRegistryService;
  readonly overlays: OverlayRegistryService;
}

const SHELL_TITLE: LocalizedText = { 'zh-CN': '外壳', en: 'Shell' };

const SHELL_GROUP: ShortcutGroup = {
  owner: SHELL_SHORTCUT_OWNER,
  title: SHELL_TITLE,
  source: 'shell',
  shortcuts: Object.entries(SHELL_SHORTCUTS).map(([name, { title, keys, layer }]) => ({
    id: shortcutIdOf(SHELL_SHORTCUT_OWNER, name),
    title,
    keys,
    layer,
  })),
};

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

/** 快捷键清单 `ctx.shortcuts` 的实现（需求 0048）：外壳的声明加上组件、弹层两张登记表，变了就重算。 */
export class ShortcutCatalogService extends Service implements ShortcutCatalog {
  private readonly sources: ShortcutSources;
  private readonly changes = createChangeNotifier();
  private listCache: readonly ShortcutGroup[] | undefined;

  constructor(ctx: Context, sources: ShortcutSources) {
    super(ctx, 'shortcuts');
    this.sources = sources;
    const handleChange = (): void => {
      this.listCache = undefined;
      this.changes.notify();
    };
    sources.components.subscribe(handleChange);
    // 组件没起名字时这一组用卡片类型的名字
    sources.cardTypes.subscribe(handleChange);
    sources.overlays.subscribeRegistrations(handleChange);
  }

  list(): readonly ShortcutGroup[] {
    this.listCache ??= [
      SHELL_GROUP,
      ...[...this.componentGroups(), ...this.overlayGroups()]
        .filter((group) => group.shortcuts.length > 0)
        .toSorted((first, second) => first.owner.localeCompare(second.owner)),
    ];
    return this.listCache;
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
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
