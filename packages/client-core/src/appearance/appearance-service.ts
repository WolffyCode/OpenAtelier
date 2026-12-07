import {
  appearanceConfig,
  type AppearanceService,
  type ConfigStore,
  type ResolvedAppearance,
  type ThemeKind,
  type ThemeRegistry,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import { appearanceStyleText } from './appearance-style.ts';
import { resolveAppearance } from './resolve-appearance.ts';

/** 系统现在是深是浅，变了通知：平台给，浏览器里用 `matchMedia('(prefers-color-scheme: …)')`。 */
export interface ColorSchemeSource {
  current(): ThemeKind;
  /** 系统深浅变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** {@link AppearanceRuntimeService} 要用的东西。 */
export interface AppearanceServiceOptions {
  readonly config: ConfigStore;
  readonly themes: ThemeRegistry;
  readonly colorScheme: ColorSchemeSource;
}

function isSameAppearance(first: ResolvedAppearance, second: ResolvedAppearance): boolean {
  return (
    appearanceStyleText(first) === appearanceStyleText(second) &&
    first.theme.id === second.theme.id &&
    first.isSystem === second.isSystem &&
    first.systemKind === second.systemKind &&
    first.missingThemeId === second.missingThemeId
  );
}

/**
 * 客户端的 `ctx.appearance`（需求 0103）：订外观配置、主题登记表、系统深浅，任何一样变了就从头重算；
 * 算出来跟原来一样就不通知。
 */
export class AppearanceRuntimeService extends Service implements AppearanceService {
  private readonly options: AppearanceServiceOptions;
  private readonly changes = createChangeNotifier();
  // 见过的主题是深是浅：插件卸了以后，选着它的回到同一种明暗的内置主题
  private readonly kinds = new Map<string, ThemeKind>();
  private resolved: ResolvedAppearance;

  constructor(ctx: Context, options: AppearanceServiceOptions) {
    super(ctx, 'appearance');
    this.options = options;
    this.rememberKinds();
    this.resolved = this.compute();
    const { config, themes, colorScheme } = options;
    ctx.effect(() => {
      const stops = [
        config.watch(appearanceConfig, () => this.update()),
        themes.subscribe(() => {
          this.rememberKinds();
          this.update();
        }),
        colorScheme.subscribe(() => this.update()),
      ];
      return () => stops.forEach((stop) => stop());
    }, 'ctx.appearance');
  }

  current(): ResolvedAppearance {
    return this.resolved;
  }

  watch(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private rememberKinds(): void {
    this.options.themes.list().forEach((theme) => this.kinds.set(theme.id, theme.kind));
  }

  private compute(): ResolvedAppearance {
    const { config, themes, colorScheme } = this.options;
    return resolveAppearance({
      values: config.get(appearanceConfig),
      themeOf: (id) => themes.get(id),
      systemKind: colorScheme.current(),
      kindOf: (id) => this.kinds.get(id),
    });
  }

  private update(): void {
    const next = this.compute();
    if (isSameAppearance(next, this.resolved)) {
      return;
    }
    this.resolved = next;
    this.changes.notify();
  }
}
