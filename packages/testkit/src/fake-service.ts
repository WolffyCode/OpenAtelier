import {
  clientIdSchema,
  createCancellation,
  RemoteError,
  wireName,
  z,
  type Cursor,
  type HostId,
  type ServiceContract,
  type ServiceImplementation,
  type ServiceProxy,
  type ServiceStatus,
  type SourcePosition,
  type TopicListener,
  type TopicOpening,
  type TopicSpec,
  type TopicSubscription,
} from '@openatelier/sdk';

/** 一个假后台服务：插件作者单测前端半时用它顶替 host 上的那一半。 */
export interface FakeService<Contract extends ServiceContract> {
  /** 跟 `ctx.hosts.proxy(契约)` 一样用的代理。 */
  readonly proxy: ServiceProxy<Contract>;
  /**
   * 改可用状态，照真实 host：不可用时调用回 `UNAVAILABLE`、开着的订阅先停着（不算 `onClosed`）；恢复后自己重订，
   * 订阅方收到新的开场。
   */
  setStatus(status: ServiceStatus): void;
}

/** 假服务只认这一台 host；不给就哪台都认。 */
export interface FakeServiceOptions {
  readonly hostId?: HostId;
}

const FAKE_CLIENT_ID = clientIdSchema.parse('fake-service-client');
const FAKE_EPOCH = 'fake-service';
const AVAILABLE: ServiceStatus = { available: true };

type AnyTopicListener = TopicListener<TopicSpec>;
type AnyImplementation = ServiceImplementation<ServiceContract>;

function invalidInput(member: string, error: z.ZodError): RemoteError {
  return new RemoteError({
    code: 'INVALID_INPUT',
    message: `${member} 的参数不合声明：${error.message}`,
  });
}

function unavailable(member: string): RemoteError {
  return new RemoteError({ code: 'UNAVAILABLE', message: `${member} 现在不可用` });
}

/**
 * 一条订阅：按实现给的开场和增量交给订阅方，增量照 host 的规矩编号（`host` 序号的话题由这里编，`source` 的用实现给的位置）；
 * 开场之前推来的增量先攒着。
 */
class FakeSubscription {
  private readonly spec: TopicSpec;
  private readonly listener: AnyTopicListener;
  private readonly open: (sink: FakeSink) => Promise<TopicSubscription<TopicSpec>>;
  private subscription: TopicSubscription<TopicSpec> | undefined;
  private cursor: Cursor | undefined;
  private pending: { readonly event: unknown; readonly position?: SourcePosition }[] = [];
  private isOpen = false;
  private isClosed = false;

  constructor(parts: {
    readonly spec: TopicSpec;
    readonly listener: AnyTopicListener;
    readonly open: (sink: FakeSink) => Promise<TopicSubscription<TopicSpec>>;
  }) {
    this.spec = parts.spec;
    this.listener = parts.listener;
    this.open = parts.open;
  }

  /** 订上（或者服务恢复后重订）。 */
  async start(): Promise<void> {
    this.isOpen = false;
    this.pending = [];
    const sink: FakeSink = {
      push: (event, position) => this.receive(event, position),
      refresh: (event) => this.deliver(event, this.cursor),
      reset: () => {
        this.pause();
        this.start().catch((error: unknown) => this.fail(error));
      },
    };
    const subscription = await this.open(sink);
    if (this.isClosed) {
      subscription.dispose();
      return;
    }
    this.subscription = subscription;
    this.deliverOpening(subscription.opening);
  }

  /** 服务不可用：撤掉实现那边的订阅，订阅方不收到 `onClosed`。 */
  pause(): void {
    this.subscription?.dispose();
    this.subscription = undefined;
    this.isOpen = false;
  }

  close(): void {
    this.isClosed = true;
    this.pause();
  }

  currentCursor(): Cursor | undefined {
    return this.cursor;
  }

  fail(error: unknown): void {
    const remote =
      error instanceof RemoteError
        ? error
        : new RemoteError({ code: 'INTERNAL', message: String(error) });
    this.close();
    this.listener.onClosed?.(remote);
  }

  private deliverOpening(opening: TopicOpening<TopicSpec>): void {
    const position = opening.position ?? { epoch: FAKE_EPOCH, seq: this.cursor?.seq ?? 0 };
    this.cursor = { epoch: position.epoch, seq: position.seq };
    this.listener.onOpening({
      mode: opening.mode,
      reason: opening.reason,
      data: this.spec.snapshot.parse(opening.data),
      cursor: this.cursor,
    });
    this.isOpen = true;
    for (const { event, position: eventPosition } of this.pending.splice(0)) {
      this.receive(event, eventPosition);
    }
  }

  private receive(event: unknown, position?: SourcePosition): void {
    if (this.isClosed) {
      return;
    }
    if (!this.isOpen) {
      this.pending.push({ event, ...(position === undefined ? {} : { position }) });
      return;
    }
    const current = this.cursor ?? { epoch: FAKE_EPOCH, seq: 0 };
    if (position !== undefined && position.seq <= current.seq) {
      return;
    }
    this.deliver(event, position ?? { epoch: current.epoch, seq: current.seq + 1 });
  }

  private deliver(event: unknown, cursor: Cursor | undefined): void {
    if (this.isClosed || cursor === undefined) {
      return;
    }
    this.cursor = cursor;
    this.listener.onEvent(this.spec.event.parse(event), cursor);
  }
}

interface FakeSink {
  readonly push: (event: unknown, position?: SourcePosition) => void;
  readonly refresh: (event: unknown) => void;
  readonly reset: () => void;
}

/** 假服务这一边：调用、订阅、可用状态。 */
class FakeServiceSide<Contract extends ServiceContract> {
  private readonly contract: Contract;
  private readonly methods: AnyImplementation['methods'];
  private readonly topics: AnyImplementation['topics'];
  private readonly hostId: HostId | undefined;
  private readonly subscriptions = new Set<FakeSubscription>();
  private status = AVAILABLE;

  constructor(
    contract: Contract,
    implementation: ServiceImplementation<Contract>,
    hostId: HostId | undefined,
  ) {
    this.contract = contract;
    this.methods = implementation.methods;
    this.topics = implementation.topics;
    this.hostId = hostId;
  }

  readonly call: ServiceProxy<Contract>['call'] = async (method, request, callOptions) => {
    const member = wireName(this.contract, method);
    const specs: Contract['methods'] = this.contract.methods;
    const spec = specs[method];
    const run = this.methods[method];
    if (spec === undefined || run === undefined) {
      throw new Error(`${member} 不在契约里`);
    }
    const { hostId, ...input } = request;
    if (!this.isReachable(hostId)) {
      throw unavailable(member);
    }
    const parsedInput = z.safeParse(spec.input, input);
    if (!parsedInput.success) {
      throw invalidInput(member, parsedInput.error);
    }
    const cancellation = createCancellation();
    const stopForwarding = callOptions?.signal?.onCancel(cancellation.cancel);
    try {
      const output = await run(parsedInput.data, {
        clientId: FAKE_CLIENT_ID,
        signal: cancellation.signal,
      });
      // 显式给出类型参数：直接传 spec.output 时 TypeScript 按约束推成 unknown，出参的类型就丢了（同 client-core 的代理）
      const parsedOutput = z.safeParse<Contract['methods'][typeof method]['output']>(
        spec.output,
        output,
      );
      if (!parsedOutput.success) {
        throw new RemoteError({
          code: 'INTERNAL',
          message: `${member} 回的出参不合声明：${parsedOutput.error.message}`,
        });
      }
      return parsedOutput.data;
    } finally {
      stopForwarding?.();
    }
  };

  readonly watch: ServiceProxy<Contract>['watch'] = (topic, request, listener) => {
    const member = wireName(this.contract, topic);
    const specs: Contract['topics'] = this.contract.topics;
    const spec = specs[topic];
    const open = this.topics[topic];
    if (spec === undefined || open === undefined) {
      throw new Error(`${member} 不在契约里`);
    }
    const { hostId, resumeFrom, ...args } = request;
    const parsedArgs = z.safeParse(spec.args, args);
    if (!parsedArgs.success) {
      throw invalidInput(member, parsedArgs.error);
    }
    const subscription = new FakeSubscription({
      spec,
      listener,
      open: (sink) => open(parsedArgs.data, { cursor: resumeFrom }, sink),
    });
    this.subscriptions.add(subscription);
    // 还没连上的 host 先挂着，照真实的代理
    if (this.isReachable(hostId)) {
      subscription.start().catch((error: unknown) => subscription.fail(error));
    }
    return {
      cursor: () => subscription.currentCursor(),
      close: () => {
        this.subscriptions.delete(subscription);
        subscription.close();
      },
    };
  };

  setStatus(next: ServiceStatus): void {
    const wasAvailable = this.status.available;
    this.status = next;
    for (const subscription of this.subscriptions) {
      if (!next.available) {
        subscription.pause();
      } else if (!wasAvailable) {
        subscription.start().catch((error: unknown) => subscription.fail(error));
      }
    }
  }

  private isReachable(hostId: HostId): boolean {
    const isThisHost = this.hostId === undefined || hostId === this.hostId;
    return isThisHost && this.status.available;
  }
}

/**
 * 建一个假后台服务：给契约和它的实现（跟 host 上 `ctx.remote.provide` 写的是同一种），返回跟 `ctx.hosts.proxy(契约)`
 * 同样用的代理。入参、出参、订阅参数、开场和增量都照契约校验；调用方的取消信号传给实现。浏览器和 Node 里都能用。
 */
export function createFakeService<Contract extends ServiceContract>(
  contract: Contract,
  implementation: ServiceImplementation<Contract>,
  options: FakeServiceOptions = {},
): FakeService<Contract> {
  const side = new FakeServiceSide(contract, implementation, options.hostId);
  return {
    proxy: { call: side.call, watch: side.watch },
    setStatus: (status) => side.setStatus(status),
  };
}
