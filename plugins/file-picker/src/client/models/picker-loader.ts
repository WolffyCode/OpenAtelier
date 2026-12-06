// 读目录：先出第一页，界面能马上画；剩下的用大页在后台拉完，排序、按字母跳、筛当前目录都要整份目录在客户端（0028）
import {
  createCancellation,
  FS_PAGE_MAX,
  RemoteError,
  type CancelSignal,
  type Cancellation,
  type FsEntry,
  type FsSegment,
  type FsSort,
  type fsContract,
  type HostId,
  type ServiceProxy,
} from '@openatelier/sdk';

/** 读失败的原因：不存在、没权限、超时（受系统隐私保护的目录读不到）、连不上那台电脑、别的错。 */
type ReadFailure = 'not-found' | 'permission-denied' | 'timeout' | 'unavailable' | 'failed';

/**
 * 当前目录读到哪了。`locating`：还在问主目录在哪，`path` 是 `null`；`loading`：第一页还没回；`partial`：第一页到了，
 * 后面的还在拉；`complete`：拉完了；`failed`：读失败了（`failure` 写明是哪种），弹层不关。
 */
export interface Listing {
  readonly status: 'locating' | 'loading' | 'partial' | 'complete' | 'failed';
  readonly path: string | null;
  readonly segments: readonly FsSegment[];
  readonly parent: string | null;
  readonly entries: readonly FsEntry[];
  readonly failure: ReadFailure | null;
}

/** 还在问主目录在哪。 */
export const LOCATING: Listing = {
  status: 'locating',
  path: null,
  segments: [],
  parent: null,
  entries: [],
  failure: null,
};

/** 读一次要知道的：哪台电脑的哪个目录，按什么排（只影响第一页先拿到哪些）。 */
export interface ListRequest {
  readonly hostId: HostId;
  readonly path: string;
  readonly order: FsSort;
}

/** 读的进展交给谁：模型实例的取消信号（实例销毁时停下），每有进展就调 `onUpdate`。 */
export interface ListSink {
  readonly signal: CancelSignal;
  readonly onUpdate: (listing: Listing) => void;
}

const FAILURE_BY_CODE: Readonly<Partial<Record<RemoteError['code'], ReadFailure>>> = {
  NOT_FOUND: 'not-found',
  PERMISSION_DENIED: 'permission-denied',
  TIMEOUT: 'timeout',
  UNAVAILABLE: 'unavailable',
};

function failureOf(error: unknown): ReadFailure {
  return error instanceof RemoteError ? (FAILURE_BY_CODE[error.code] ?? 'failed') : 'failed';
}

/**
 * 选择器读目录的那一半：同一时间只读一个目录，换目录时取消上一次还没读完的（读请求带取消信号，host 那边也停下）。
 * 读的结果都经 `onUpdate` 交出去，自己不碰模型状态。
 */
export class DirectoryLoader {
  private readonly fs: ServiceProxy<typeof fsContract>;
  private readonly logError: (message: string, error: unknown) => void;
  private current: Cancellation | undefined;
  private stopLinking: (() => void) | undefined;

  constructor(options: {
    readonly fs: ServiceProxy<typeof fsContract>;
    readonly logError: (message: string, error: unknown) => void;
  }) {
    this.fs = options.fs;
    this.logError = options.logError;
  }

  /** 主目录在哪：常用位置里的个人目录。 @throws（Promise 失败）问不到、或者后台没给个人目录时 */
  async locateHome(hostId: HostId, sink: ListSink): Promise<string> {
    const signal = this.restart(sink.signal);
    const places = await this.fs.call('places', { hostId }, { signal });
    const home = places.favorites.find((place) => place.kind === 'home');
    if (home === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `${hostId} 没给主目录` });
    }
    return home.path;
  }

  /**
   * 读一个目录，先交出第一页，再一页页交出拉到的全部；被下一次读取消、实例销毁时悄悄停下。读失败交出 `failed`，不抛错。
   */
  async load(request: ListRequest, sink: ListSink): Promise<void> {
    const signal = this.restart(sink.signal);
    const base = { ...LOCATING, status: 'loading', path: request.path } as const;
    sink.onUpdate(base);
    let listing: Listing = base;
    try {
      let cursor: string | undefined;
      do {
        const page = await this.fetchPage(request, { cursor, signal });
        if (signal.isCancelled) {
          return;
        }
        cursor = page.nextCursor ?? undefined;
        listing = {
          status: cursor === undefined ? 'complete' : 'partial',
          path: page.path,
          segments: page.segments,
          parent: page.parent,
          entries: [...listing.entries, ...page.entries],
          failure: null,
        };
        sink.onUpdate(listing);
      } while (cursor !== undefined);
    } catch (error) {
      this.settleFailure(error, { signal, sink, listing });
    }
  }

  // 第一页用后台的默认页长，界面能先画；后面的用大页拉完。要全部项（含隐藏的），显示隐藏文件由客户端筛
  private fetchPage(
    request: ListRequest,
    page: { readonly cursor: string | undefined; readonly signal: CancelSignal },
  ) {
    const { hostId, path, order } = request;
    const next = page.cursor === undefined ? {} : { cursor: page.cursor, limit: FS_PAGE_MAX };
    return this.fs.call(
      'list',
      { hostId, path, showHidden: true, sort: order, ...next },
      { signal: page.signal },
    );
  }

  /** 问主目录失败了：交出一个没有路径的 `failed`。 */
  reportLocateFailure(error: unknown, sink: ListSink): void {
    if (!sink.signal.isCancelled) {
      sink.onUpdate({ ...LOCATING, status: 'failed', failure: failureOf(error) });
    }
  }

  private settleFailure(
    error: unknown,
    context: { signal: CancelSignal; sink: ListSink; listing: Listing },
  ): void {
    if (context.signal.isCancelled) {
      return;
    }
    if (!(error instanceof RemoteError)) {
      this.logError(`读目录 ${String(context.listing.path)} 出错了`, error);
    }
    context.sink.onUpdate({ ...context.listing, status: 'failed', failure: failureOf(error) });
  }

  // 取消上一次还没读完的，换一个新的信号；模型实例销毁时它也跟着取消
  private restart(instanceSignal: CancelSignal): CancelSignal {
    this.current?.cancel();
    this.stopLinking?.();
    const cancellation = createCancellation();
    this.stopLinking = instanceSignal.onCancel(cancellation.cancel);
    this.current = cancellation;
    return cancellation.signal;
  }
}
