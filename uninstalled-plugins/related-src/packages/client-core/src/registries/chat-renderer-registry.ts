import type {
  ChatRendererDefinition,
  ChatRendererRegistry,
  ChatRenderScope,
  ChatRenderScopeOptions,
  ChatRenderSubject,
  ChatSessionInfo,
  ComposerControlDefinition,
  ComposerSlot,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';
import { rankRenderers } from './chat-renderer-ranking.ts';

/** 同一个渲染器在一张卡里出错几次就停用（需求 0029）。 */
export const FAILURES_BEFORE_DISABLED = 3;

/**
 * 渲染器登记表 `ctx.chatRenderers` 的实现：只管登记、撤销、匹配，不画。登记是登记方 fiber 上的副作用，
 * 插件卸掉时自动撤掉；登记和撤销都通知所有渲染范围重新匹配。
 */
export class ChatRendererRegistryService extends Service implements ChatRendererRegistry {
  private readonly renderers = new Map<string, ChatRendererDefinition>();
  private readonly controls = new Map<string, ComposerControlDefinition>();
  private readonly changes = createChangeNotifier();
  private readonly pluginTable: PluginTable;
  // 出厂插件登记的那几份定义：同样具体时排在第三方的后面
  private readonly bundled = new WeakSet<ChatRendererDefinition>();

  constructor(ctx: Context, pluginTable: PluginTable) {
    super(ctx, 'chatRenderers');
    this.pluginTable = pluginTable;
  }

  register(renderer: ChatRendererDefinition): () => Promise<void> {
    const kind = this.pluginTable.identityOf(this.ctx.fiber)?.kind;
    return this.ctx.effect(() => {
      if (this.renderers.has(renderer.id)) {
        throw new Error(`渲染器 ${renderer.id} 已经登记过了`);
      }
      const forget = this.pluginTable.note(this.ctx.fiber, 'chatRenderers', renderer.id);
      this.renderers.set(renderer.id, renderer);
      if (kind === 'system' || kind === 'official') {
        this.bundled.add(renderer);
      }
      this.changes.notify();
      return () => {
        this.renderers.delete(renderer.id);
        this.bundled.delete(renderer);
        forget();
        this.changes.notify();
      };
    }, `ctx.chatRenderers.register(${renderer.id})`);
  }

  addComposerControl(control: ComposerControlDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.controls.has(control.id)) {
        throw new Error(`输入区控件 ${control.id} 已经加过了`);
      }
      const forget = this.pluginTable.note(this.ctx.fiber, 'composerControls', control.id);
      this.controls.set(control.id, control);
      this.changes.notify();
      return () => {
        this.controls.delete(control.id);
        forget();
        this.changes.notify();
      };
    }, `ctx.chatRenderers.addComposerControl(${control.id})`);
  }

  createScope(options: ChatRenderScopeOptions = {}): ChatRenderScope {
    return new RenderScope(this, options.preferences ?? {});
  }

  /** 登记了的渲染器。 */
  allRenderers(): Iterable<ChatRendererDefinition> {
    return this.renderers.values();
  }

  /** 是不是出厂插件登记的渲染器。 */
  isBundled(renderer: ChatRendererDefinition): boolean {
    return this.bundled.has(renderer);
  }

  /** 加了的输入区控件。 */
  allControls(): Iterable<ComposerControlDefinition> {
    return this.controls.values();
  }

  /** 登记表变了（登记、撤掉）就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 渲染器、控件出错时记日志：只带 id 和种类，不带条目内容。 */
  logFailure(message: string, error: unknown): void {
    this.ctx.logger('chat-renderers').warn(message, error);
  }
}

// 一张卡里的匹配状态：出错计数按登记的那一份定义记，重新登记（插件重新加载）是新对象，自然从头算
class RenderScope implements ChatRenderScope {
  private readonly failures = new WeakMap<ChatRendererDefinition, number>();
  // 条目原地更新时换新对象，所以按 data 这个对象缓存 schema 的结果就不会过期
  private readonly schemaResults = new WeakMap<object, Map<ChatRendererDefinition, boolean>>();
  private readonly changes = createChangeNotifier();
  private readonly registry: ChatRendererRegistryService;
  private preferences: Readonly<Record<string, string>>;
  private changeCount = 0;
  private readonly stopWatchingRegistry: () => void;

  constructor(
    registry: ChatRendererRegistryService,
    preferences: Readonly<Record<string, string>>,
  ) {
    this.registry = registry;
    this.preferences = preferences;
    this.stopWatchingRegistry = registry.subscribe(() => this.changed());
  }

  candidatesFor(subject: ChatRenderSubject): readonly ChatRendererDefinition[] {
    const ranked = rankRenderers(this.registry.allRenderers(), subject, {
      preferredId: this.preferences[subject.kind],
      isBundled: (renderer) => this.registry.isBundled(renderer),
    });
    return ranked.filter((renderer) => this.isUsable(renderer, subject));
  }

  reportFailure(
    renderer: ChatRendererDefinition,
    subject: ChatRenderSubject,
    error: unknown,
  ): void {
    const count = (this.failures.get(renderer) ?? 0) + 1;
    this.failures.set(renderer, count);
    this.registry.logFailure(
      `渲染器 ${renderer.id} 画 ${subject.kind} 时出错了（第 ${count} 次）`,
      error,
    );
    if (count === FAILURES_BEFORE_DISABLED) {
      this.changed();
    }
  }

  reportControlFailure(control: ComposerControlDefinition, error: unknown): void {
    this.registry.logFailure(`输入区控件 ${control.id} 画的时候出错了，先不显示它`, error);
  }

  controlsFor(slot: ComposerSlot, session: ChatSessionInfo): readonly ComposerControlDefinition[] {
    const inSlot = [...this.registry.allControls()].filter((control) => control.slot === slot);
    const shown = inSlot.filter((control) => this.isControlShown(control, session));
    return shown.toSorted(
      (first, second) => first.order - second.order || first.id.localeCompare(second.id),
    );
  }

  setPreferences(preferences: Readonly<Record<string, string>>): void {
    this.preferences = preferences;
    this.changed();
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  revision(): number {
    return this.changeCount;
  }

  dispose(): void {
    this.stopWatchingRegistry();
  }

  private changed(): void {
    this.changeCount += 1;
    this.changes.notify();
  }

  private isUsable(renderer: ChatRendererDefinition, subject: ChatRenderSubject): boolean {
    const isDisabled = (this.failures.get(renderer) ?? 0) >= FAILURES_BEFORE_DISABLED;
    if (isDisabled || !renderer.match.versions.includes(subject.version)) {
      return false;
    }
    return this.passesSchema(renderer, subject.data);
  }

  private passesSchema(renderer: ChatRendererDefinition, data: unknown): boolean {
    if (renderer.schema === null) {
      return true;
    }
    if (typeof data !== 'object' || data === null) {
      return renderer.schema.safeParse(data).success;
    }
    const results = this.schemaResults.get(data) ?? new Map<ChatRendererDefinition, boolean>();
    this.schemaResults.set(data, results);
    const cached = results.get(renderer);
    if (cached !== undefined) {
      return cached;
    }
    const passes = renderer.schema.safeParse(data).success;
    results.set(renderer, passes);
    return passes;
  }

  private isControlShown(control: ComposerControlDefinition, session: ChatSessionInfo): boolean {
    if (control.when === null) {
      return true;
    }
    try {
      return control.when(session);
    } catch (error) {
      // 控件出错只隐藏它自己（需求 0029），记一笔就够了
      this.registry.logFailure(`输入区控件 ${control.id} 的 when 出错了，先不显示它`, error);
      return false;
    }
  }
}
