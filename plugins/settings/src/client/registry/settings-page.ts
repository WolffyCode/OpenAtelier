import {
  declaredOpenOf,
  isShowing,
  jsonValueSchema,
  revealIn,
  REVEAL_COMMAND,
  type ComponentDefinition,
  type DisplayText,
  type FocusResult,
  type HostConnectionState,
  type HostId,
  type JsonValue,
  type MountedComponent,
  type OpenLocation,
  type OpenRequest,
  type OpenResult,
  type SettingsGroup,
  type TabId,
  createCardId,
  createChangeNotifier,
  createTabId,
} from '@openatelier/sdk';
import type { ComponentsApi } from '@openatelier/ui';
import type { SettingsDestination, SettingsEntry, SettingsStep } from './settings-definitions.ts';
import type { SettingsRegistry } from './settings-registry.ts';

/** 设置页用到的组件宿主门面那几样：挂内容、等模型建好、读建好的模型、查组件登记表。 */
export type SettingsComponents = Pick<
  ComponentsApi,
  'mount' | 'whenReady' | 'model' | 'definition' | 'acceptorsOf'
>;

/** 一层里的一份内容：哪个组件、什么参数；`entryId` 是它是哪一页、哪一节的（往下开的层没有）。 */
export interface SettingsContent {
  readonly contentId: TabId;
  readonly component: string;
  readonly params: JsonValue;
  readonly entryId: string | undefined;
}

/**
 * 一层（需求 0270）。`entryId` 是页、子页的第一层（往下开的层没有）；`contents` 是这一层挂着的内容：页的第一层是页自己的内容加
 * 插进来的节，往下开的层只有一份。主机组的页在本机 host 连不上时不挂内容（`isWaitingForHost`），连上了再挂。
 */
export interface SettingsLayer {
  readonly id: string;
  readonly entryId: string | undefined;
  readonly contents: readonly SettingsContent[];
  readonly isWaitingForHost: boolean;
}

/** 设置正看着哪：某一组的总览页，或者某一页。 */
type SettingsWhere =
  | { readonly kind: 'overview'; readonly group: SettingsGroup }
  | { readonly kind: 'page'; readonly pageId: string };

/** 被撤掉的那一页：叫什么、哪个插件提供的。 */
export interface WithdrawnPage {
  readonly title: DisplayText;
  readonly ownerId: string;
}

/** 设置页现在的样子；没变时是同一个对象。 */
export interface SettingsPageState {
  readonly isOpen: boolean;
  readonly where: SettingsWhere;
  /** 这一页开着的层，最后一层露着；总览页时是空的。 */
  readonly layers: readonly SettingsLayer[];
  /** 正看着的页被撤掉了（插件停用、卸载、起不来被停）：回到总览页时说一句是哪一页、哪个插件的；再换个地方就清掉。 */
  readonly withdrawn: WithdrawnPage | null;
}

type Rejection = Extract<OpenResult, { readonly status: 'rejected' }>;
type Placement =
  { readonly status: 'opened' | 'focused'; readonly content: SettingsContent } | Rejection;
type FoundContent = { readonly index: number; readonly content: SettingsContent };

/** 主机下拉里的一台（需求 0303）。 */
export interface SettingsHostChoice {
  readonly hostId: HostId;
  /** 握手时报的机器名；没报过是 `null`。 */
  readonly name: string | null;
  readonly state: HostConnectionState | undefined;
  readonly isLocal: boolean;
}

/**
 * 主机组对着哪台（需求 0300、0303）：左栏主机下拉选的那台，没选是本机；不写死本机，留着连几台。主机组的页挂内容时带上它的 id，
 * 左栏组名、目录条、「连不上」的占位写它的名字、画它的状态点。
 */
export interface SettingsHost {
  /** 选中的那台；本机也还没连上过时是 `null`。断线保留。 */
  selected(): HostId | null;
  /** 选中的那台连着时是它的 id；断着、没连上过是 `null`（主机组的页先不挂内容）。 */
  current(): HostId | null;
  /** 选中那台握手时报的机器名；还没连上过是 `null`，断线保留。 */
  name(): string | null;
  /** 选中那台的连接此刻怎样；还没连上过是 `undefined`。 */
  state(): HostConnectionState | undefined;
  /** 下拉里列的：登记过、连上过的主机，按登记的先后。 */
  choices(): readonly SettingsHostChoice[];
  /** 换成这一台；不在下拉里的不理。 */
  select(hostId: HostId): void;
  subscribe(listener: () => void): () => void;
}

const FIRST_GROUP: SettingsGroup = 'system';
// 第 index 层后面那一层之后：已经开着同一个时，再后面的层收掉
const LAYERS_TO_NEXT = 2;
const CLOSED: SettingsPageState = {
  isOpen: false,
  where: { kind: 'overview', group: FIRST_GROUP },
  layers: [],
  withdrawn: null,
};

// 规范化后的参数跟画布上页签的参数一样，都是能存成 JSON 的值
function normalizedTarget(acceptor: ComponentDefinition, target: JsonValue): JsonValue {
  return jsonValueSchema.parse(acceptor.model.params.parse(target));
}

/**
 * 设置页（需求 0048、0269、0270）：开着没有、正看哪一页、这一页开着哪几层。一次只露最后一层；上面几层挂着、照常画（只是藏起来），
 * 回来时滚动位置、填了一半的字、点进去的那一行都在（需求 0299）；退掉的层撤掉。往下一层就是层里的内容发的打开请求
 * （`target: 'next'`）。换页从那一页的第一层开始；关上只是暂停，再开还在原来那一层。内容经组件宿主门面挂在内核里，设置插件停了
 * 由服务中介跟着撤（需求 0269）。上面几层的视图一直挂着，只是 `isFocused` 为假：往 window、document 上挂监听（截键之类）的
 * 视图要自己按 `isFocused` 停，不然藏着时照样截（0299 一审 S2）。
 */
export class SettingsPage {
  private readonly registry: SettingsRegistry;
  private readonly components: SettingsComponents;
  private readonly host: SettingsHost;
  private readonly logError: (message: string, error: unknown) => void;
  private readonly mounted = new Map<TabId, MountedComponent>();
  // 开到主机组的页时本机 host 断着：第一层在等它，往下开的路、提示先记在那一层上，连上了接着走（一审 S12）
  private readonly waitingDestinations = new Map<string, SettingsDestination>();
  private readonly changes = createChangeNotifier();
  private state: SettingsPageState = CLOSED;
  // 正看着的页叫什么、在哪一组：它被撤掉时登记表里已经查不到了
  private openedPage: (WithdrawnPage & { readonly group: SettingsGroup }) | undefined;

  constructor(parts: {
    readonly registry: SettingsRegistry;
    readonly components: SettingsComponents;
    readonly host: SettingsHost;
    readonly logError: (message: string, error: unknown) => void;
  }) {
    this.registry = parts.registry;
    this.components = parts.components;
    this.host = parts.host;
    this.logError = parts.logError;
    this.registry.subscribe(() => this.handleRegistryChange());
    this.host.subscribe(() => this.handleHostChange());
  }

  getState(): SettingsPageState {
    return this.state;
  }

  /** 设置页的样子变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 打开设置，停在原来那一层。 */
  show(): void {
    this.publish({ ...this.state, isOpen: true });
  }

  /** 离开设置：层都留着，模型暂停。 */
  close(): void {
    if (this.state.isOpen) {
      this.publish({ ...this.state, isOpen: false });
    }
  }

  toggle(): void {
    if (this.state.isOpen) {
      this.close();
    } else {
      this.show();
    }
  }

  /** 到某一组的总览页：这一页开着的层都撤掉。 */
  openOverview(group: SettingsGroup): void {
    this.openedPage = undefined;
    this.replaceLayers([]);
    this.publish({ isOpen: true, where: { kind: 'overview', group }, layers: [], withdrawn: null });
  }

  /**
   * 打开一页（或子页）到它的第一层，再照 `destination.path` 一层层往下开；最后一层的模型建好（或建失败）时兑现。走不通的那一步
   * 记日志，停在它前面。子页先排好它的父页。
   * @throws（Promise 失败）没有这一页时
   */
  async open(id: string, destination: SettingsDestination = {}): Promise<void> {
    const { page, target, group } = this.openableOf(id);
    const layers = [this.createEntryLayer(page)];
    if (target !== page) {
      layers.push(this.createEntryLayer(target));
    }
    const waiting = layers.at(-1)?.isWaitingForHost === true ? layers.at(-1) : undefined;
    const reached = waiting === undefined ? this.follow(layers, destination.path ?? []) : 0;
    this.openedPage = { title: page.title, ownerId: page.ownerId, group };
    this.replaceLayers(layers);
    if (waiting !== undefined) {
      this.waitingDestinations.set(waiting.id, destination);
    }
    this.publish({
      isOpen: true,
      where: { kind: 'page', pageId: page.id },
      layers,
      withdrawn: null,
    });
    if (waiting === undefined) {
      await this.revealReached(destination, reached);
    }
  }

  /**
   * 要开的那一页（或子页）、它所在的顶上那一页和组。
   * @throws 没有这一页、或者它是一节时
   */
  private openableOf(id: string): {
    readonly page: SettingsEntry;
    readonly target: SettingsEntry;
    readonly group: SettingsGroup;
  } {
    const page = this.registry.pageOf(id);
    const target = this.registry.get(id);
    const group = this.registry.groupOf(id);
    if (page === undefined || target === undefined || group === undefined) {
      throw new Error(`设置里没有 ${id} 这一页`);
    }
    if (target.place.kind === 'section') {
      throw new Error(`${id} 是一节，打开它所在的页`);
    }
    return { page, target, group };
  }

  // 没走到头时提示不交出去：它说的是最后一层里的事
  private async revealReached(destination: SettingsDestination, reached: number): Promise<void> {
    const isAllReached = reached === (destination.path ?? []).length;
    await this.revealLast(isAllReached ? destination.hints : undefined, destination.entryId);
  }

  /** 回上一层；在一页的第一层回到这一组的总览页。已经在总览页时什么都不做，返回 `false`。 */
  back(): boolean {
    const { where, layers } = this.state;
    if (where.kind === 'overview') {
      return false;
    }
    this.backTo(layers.length - 1);
    return true;
  }

  /** 退到只剩前 `depth` 层；0 是这一组的总览页。 */
  backTo(depth: number): void {
    const { where, layers } = this.state;
    if (where.kind === 'overview' || depth >= layers.length) {
      return;
    }
    if (depth <= 0) {
      this.openOverview(this.openedPage?.group ?? FIRST_GROUP);
      return;
    }
    const kept = layers.slice(0, depth);
    this.replaceLayers(kept);
    this.publish({ ...this.state, layers: kept, withdrawn: null });
  }

  /**
   * 设置里的内容发来的打开请求：在它那一层后面开一层，等新的模型建好（或建失败）再回。
   * @throws（Promise 失败）发起的内容已经撤掉了、`target` 不合接收组件的参数 schema 时
   */
  async openNext(sourceId: TabId, request: OpenRequest): Promise<OpenResult> {
    const found = this.requireContent(sourceId);
    const source = found.content;
    const layers = [...this.state.layers];
    const placement = this.place(layers, found, request);
    if (placement.status === 'rejected') {
      if (placement.reason !== 'no-acceptor') {
        const message = `组件 ${source.component} 的 opens 里没有能在设置里用的 ${request.kind}`;
        this.logError(`设置里的打开请求被拒了：${placement.reason}`, new Error(message));
      }
      return placement;
    }
    this.replaceLayers(layers);
    this.publish({ ...this.state, layers, withdrawn: null });
    const { content } = placement;
    await this.components.whenReady(content.contentId);
    void this.reveal(content, request.hints ?? null);
    return { status: placement.status, cardId: createCardId(), tabId: content.contentId };
  }

  /** `ctx.open.locate`：开着的层里已经显示着这个东西的内容。 */
  locate(sourceId: TabId, step: SettingsStep): OpenLocation[] {
    this.requireContent(sourceId);
    return this.state.layers
      .flatMap((layer) => layer.contents)
      .filter((content) => this.isContentShowing(content, step))
      .map((content) => ({ cardId: createCardId(), tabId: content.contentId }));
  }

  /** `ctx.open.focus`：退到这份内容所在的那一层。 */
  focus(sourceId: TabId, location: OpenLocation): FocusResult {
    this.requireContent(sourceId);
    const index = this.state.layers.findIndex((layer) =>
      layer.contents.some((content) => content.contentId === location.tabId),
    );
    if (index < 0) {
      return { status: 'rejected', reason: 'not-found' };
    }
    this.backTo(index + 1);
    return { status: 'focused', ...location };
  }

  // 页、子页的第一层：自己的内容在上，插进来的节按先后在下；主机组的页带本机 host 的 id，还没连上就先不挂
  private createEntryLayer(entry: SettingsEntry): SettingsLayer {
    const params = this.paramsOf(entry);
    const contents =
      params === null
        ? []
        : this.partsOf(entry).map(({ component, entryId }) =>
            this.createContent(component, params, entryId),
          );
    return { id: entry.id, entryId: entry.id, contents, isWaitingForHost: params === null };
  }

  // 主机组的页对着本机 host（参数带它的 id，不写死）；还没连上是 null，先不挂
  private paramsOf(entry: SettingsEntry): JsonValue | null {
    if (this.registry.groupOf(entry.id) !== 'host') {
      return {};
    }
    const hostId = this.host.current();
    return hostId === null ? null : { hostId };
  }

  private partsOf(entry: SettingsEntry): { component: string; entryId: string }[] {
    return [entry, ...this.registry.sections(entry.id)].flatMap(({ id, content }) =>
      content === undefined ? [] : [{ component: content, entryId: id }],
    );
  }

  private createContent(
    component: string,
    params: JsonValue,
    entryId: string | undefined,
  ): SettingsContent {
    const content: SettingsContent = { contentId: createTabId(), component, params, entryId };
    const mounted = this.components.mount({
      tabId: content.contentId,
      componentId: component,
      params,
      host: {
        open: {
          request: (request) => this.openNext(content.contentId, request),
          locate: (kind, target) => this.locate(content.contentId, { kind, target }),
          focus: async (cardId, tabId) => this.focus(content.contentId, { cardId, tabId }),
        },
      },
    });
    this.mounted.set(content.contentId, mounted);
    return content;
  }

  /** 照一串打开请求在 `layers` 后面依次往下开（改 `layers`），回走到了几步；走不通就停下、记日志。 */
  private follow(layers: SettingsLayer[], path: readonly SettingsStep[]): number {
    for (const [reached, step] of path.entries()) {
      const index = layers.length - 1;
      const source = layers[index]?.contents.findLast(
        (content) => this.ruleOf(content, step.kind)?.target === 'next',
      );
      const placement =
        source === undefined
          ? ({ status: 'rejected', reason: 'undeclared-kind' } as const)
          : this.place(layers, { index, content: source }, step);
      if (placement.status === 'rejected') {
        this.logError(`设置走不到 ${step.kind}`, new Error(placement.reason));
        return reached;
      }
    }
    return path.length;
  }

  private ruleOf(content: SettingsContent, kind: string) {
    return declaredOpenOf(this.components.definition(content.component)?.opens ?? {}, kind);
  }

  /** 在 `from` 那份内容的那一层后面摆上要打开的东西（改 `layers`）；后面那层已经是同一个就不动。 */
  private place(layers: SettingsLayer[], from: FoundContent, request: SettingsStep): Placement {
    const { index, content: source } = from;
    const rule = this.ruleOf(source, request.kind);
    if (rule === undefined) {
      return { status: 'rejected', reason: 'undeclared-kind' };
    }
    if (rule.target !== 'next') {
      return { status: 'rejected', reason: 'wrong-place' };
    }
    const [acceptor] = this.components.acceptorsOf(request.kind);
    if (acceptor === undefined) {
      return { status: 'rejected', reason: 'no-acceptor' };
    }
    const next = layers[index + 1];
    const shown = next?.entryId === undefined ? next?.contents[0] : undefined;
    if (shown?.component === acceptor.id && this.isContentShowing(shown, request)) {
      layers.splice(index + LAYERS_TO_NEXT);
      return { status: 'focused', content: shown };
    }
    const params = normalizedTarget(acceptor, request.target);
    const content = this.createContent(acceptor.id, params, undefined);
    layers.splice(index + 1);
    layers.push({
      id: content.contentId,
      entryId: undefined,
      contents: [content],
      isWaitingForHost: false,
    });
    return { status: 'opened', content };
  }

  private isContentShowing(content: SettingsContent, step: SettingsStep): boolean {
    const component = this.components.definition(content.component);
    if (component?.accepts.includes(step.kind) !== true) {
      return false;
    }
    const model = this.components.model(content.contentId)?.model;
    const shown = { id: content.contentId, component, params: content.params, model };
    return isShowing(shown, step.target, (message, error) => this.logError(message, error));
  }

  private findContent(contentId: TabId): FoundContent | undefined {
    for (const [index, layer] of this.state.layers.entries()) {
      const content = layer.contents.find((each) => each.contentId === contentId);
      if (content !== undefined) {
        return { index, content };
      }
    }
    return undefined;
  }

  private requireContent(contentId: TabId): FoundContent {
    const found = this.findContent(contentId);
    if (found === undefined) {
      throw new Error('发起打开请求的那份设置内容已经撤掉了');
    }
    return found;
  }

  private async revealLast(
    hints: JsonValue | undefined,
    entryId: string | undefined,
  ): Promise<void> {
    const last = this.state.layers.at(-1);
    // 只交给那一节：最后一层是页的第一层时才分得出节；往下开过的层只有一份，就交给它
    const targets = (last?.contents ?? []).filter(
      (content) =>
        entryId === undefined || content.entryId === undefined || content.entryId === entryId,
    );
    await Promise.all(
      targets.map((content) =>
        hints === undefined
          ? this.components.whenReady(content.contentId)
          : this.reveal(content, hints),
      ),
    );
  }

  private async reveal(content: SettingsContent, hints: JsonValue): Promise<void> {
    const model = await this.components.whenReady(content.contentId);
    const component = this.components.definition(content.component);
    const canReveal =
      component !== undefined && Object.hasOwn(component.model.commands, REVEAL_COMMAND);
    if (model !== undefined && canReveal) {
      await revealIn(model, { target: content.params, hints }, (message, error) =>
        this.logError(message, error),
      );
    }
  }

  // 登记表变了：正看着的页没了就回到它那一组的总览页、说一句；还在就照新的表重排第一层的节，子页没了退到它前面
  private handleRegistryChange(): void {
    const { where } = this.state;
    if (where.kind === 'overview') {
      return;
    }
    if (this.registry.get(where.pageId) === undefined) {
      const withdrawn = this.openedPage;
      this.openedPage = undefined;
      this.replaceLayers([]);
      this.publish({
        isOpen: this.state.isOpen,
        where: { kind: 'overview', group: withdrawn?.group ?? FIRST_GROUP },
        layers: [],
        withdrawn:
          withdrawn === undefined ? null : { title: withdrawn.title, ownerId: withdrawn.ownerId },
      });
      return;
    }
    const layers = this.syncedLayers();
    this.replaceLayers(layers);
    this.publish({ ...this.state, layers });
  }

  // 主机变了：换了台就重开正看着的主机组的页，不然看等着它的层能不能挂上
  private handleHostChange(): void {
    if (this.isShowingOtherHost()) {
      this.reopenForSelectedHost();
      return;
    }
    this.resumeWaitingLayers();
  }

  // 换了主机：正看着的主机组的页从第一层用新那台的 id 重开，往下开的层收掉（需求 0303 D4）
  private reopenForSelectedHost(): void {
    const page = this.registry.get(this.state.layers[0]?.entryId ?? '');
    const layers = page === undefined ? [] : [this.createEntryLayer(page)];
    this.replaceLayers(layers);
    this.publish({ ...this.state, layers, withdrawn: null });
  }

  // 选中那台连上了：等着它的主机组的层挂上内容；开的时候记下的路接着往下走
  private resumeWaitingLayers(): void {
    if (!this.state.layers.some((layer) => layer.isWaitingForHost)) {
      return;
    }
    const layers = this.state.layers.map((layer) => {
      const entry = layer.entryId === undefined ? undefined : this.registry.get(layer.entryId);
      return layer.isWaitingForHost && entry !== undefined ? this.createEntryLayer(entry) : layer;
    });
    const last = layers.at(-1);
    const destination = last === undefined ? undefined : this.waitingDestinations.get(last.id);
    const isConnected = last !== undefined && !last.isWaitingForHost;
    const isResuming = destination !== undefined && isConnected;
    const reached = isResuming ? this.follow(layers, destination.path ?? []) : 0;
    this.replaceLayers(layers);
    this.publish({ ...this.state, layers });
    if (isResuming) {
      this.waitingDestinations.delete(last.id);
      this.revealReached(destination, reached).catch((error: unknown) =>
        this.logError('设置连上主机以后没开到原来要去的地方', error),
      );
    }
  }

  // 主机组的页第一层挂着的内容对着的不是选中的那台（断着时不算：断线不换台，内容留着）
  private isShowingOtherHost(): boolean {
    const { where, layers } = this.state;
    const selected = this.host.selected();
    if (
      where.kind !== 'page' ||
      selected === null ||
      this.registry.groupOf(where.pageId) !== 'host'
    ) {
      return false;
    }
    // 挂着内容时参数就是 paramsOf 给的 { hostId }
    const shown = layers[0]?.contents[0]?.params;
    return shown !== undefined && JSON.stringify(shown) !== JSON.stringify({ hostId: selected });
  }

  private syncedLayers(): SettingsLayer[] {
    const layers: SettingsLayer[] = [];
    for (const layer of this.state.layers) {
      const entry = layer.entryId === undefined ? undefined : this.registry.get(layer.entryId);
      if (layer.entryId !== undefined && entry === undefined) {
        break;
      }
      layers.push(entry === undefined ? layer : this.syncedEntryLayer(layer, entry));
    }
    return layers;
  }

  // 节变了的第一层：还在的那几份留着（模型不重建），新来的挂上，没了的由 replaceLayers 撤
  private syncedEntryLayer(layer: SettingsLayer, entry: SettingsEntry): SettingsLayer {
    const wanted = this.partsOf(entry);
    const isSame =
      wanted.length === layer.contents.length &&
      wanted.every(({ entryId }, index) => layer.contents[index]?.entryId === entryId);
    if (isSame || layer.isWaitingForHost) {
      return layer;
    }
    const params = this.paramsOf(entry);
    if (params === null) {
      // 主机断着时节变了：跟刚打开时一样整层先等着，连上了一起挂；新来的节不挂上不带 hostId 的参数（一审 S12）
      return this.createEntryLayer(entry);
    }
    const contents = wanted.map(
      ({ component, entryId }) =>
        layer.contents.find((content) => content.entryId === entryId) ??
        this.createContent(component, params, entryId),
    );
    return { ...layer, contents };
  }

  // 换成新的一串层：不在新的里的内容撤掉
  private replaceLayers(next: readonly SettingsLayer[]): void {
    const keptLayers = new Set(next.map(({ id }) => id));
    for (const layerId of [...this.waitingDestinations.keys()].filter(
      (id) => !keptLayers.has(id),
    )) {
      this.waitingDestinations.delete(layerId);
    }
    const kept = new Set(next.flatMap((layer) => layer.contents.map(({ contentId }) => contentId)));
    for (const [contentId, mounted] of [...this.mounted].filter(([id]) => !kept.has(id))) {
      mounted.release('closed');
      this.mounted.delete(contentId);
    }
  }

  private publish(next: SettingsPageState): void {
    this.state = next;
    // 开着时每一层都照常画：内核的组件宿主不画暂停的内容，藏着的层一暂停，回来就只剩空壳、滚动和输入都丢了（需求 0299）。
    // 关上设置才都暂停
    this.mounted.forEach((mounted) => mounted.setActive(next.isOpen));
    this.changes.notify();
  }
}
