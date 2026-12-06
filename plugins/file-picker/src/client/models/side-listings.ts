// 当前目录之外还要看的目录：分栏左边的上级、选中的文件夹那一列，列表里就地展开的文件夹。
// 每个目录一个读取器，各读各的；不再需要的马上停下、丢掉，读好的留着，换过去时不用再读一遍
import {
  type CancelSignal,
  type Cancellation,
  type fsContract,
  type FsSort,
  type HostId,
  type ServiceProxy,
} from '@openatelier/sdk';
import { childCancellation } from './latest-only.ts';
import { DirectoryLoader, LOCATING, type Listing } from './picker-loader.ts';

/** 读到的别的目录，按路径。 */
export type SideListingMap = Readonly<Record<string, Listing>>;

interface SideEntry {
  listing: Listing;
  readonly cancellation: Cancellation | undefined;
}

/** 要哪些目录：哪台电脑上的哪几个，按什么排（只影响第一页先拿到哪些）。 */
export interface SideNeeds {
  readonly hostId: HostId;
  readonly paths: readonly string[];
  readonly order: FsSort;
}

/**
 * 当前目录之外要读的那些目录。`sync` 给出现在要哪些：没有的开始读，不要了的停下丢掉；读的进展、留下的都经 `onChange`
 * 交出整份。模型实例销毁时（`instanceSignal`）全部停下。
 */
export class SideListings {
  private readonly fs: ServiceProxy<typeof fsContract>;
  private readonly logError: (message: string, error: unknown) => void;
  private readonly instanceSignal: CancelSignal;
  private readonly onChange: (listings: SideListingMap) => void;
  private readonly entries = new Map<string, SideEntry>();

  constructor(options: {
    readonly fs: ServiceProxy<typeof fsContract>;
    readonly logError: (message: string, error: unknown) => void;
    readonly instanceSignal: CancelSignal;
    readonly onChange: (listings: SideListingMap) => void;
  }) {
    this.fs = options.fs;
    this.logError = options.logError;
    this.instanceSignal = options.instanceSignal;
    this.onChange = options.onChange;
  }

  /** 现在要这些目录：不要了的停下丢掉，还没有的开始读。 */
  sync(needs: SideNeeds): void {
    const wanted = new Set(needs.paths);
    let isChanged = false;
    for (const [path, entry] of this.entries) {
      if (!wanted.has(path)) {
        entry.cancellation?.cancel();
        this.entries.delete(path);
        isChanged = true;
      }
    }
    if (isChanged) {
      this.publish();
    }
    for (const path of wanted) {
      if (!this.entries.has(path)) {
        this.startLoading(path, needs);
      }
    }
  }

  /**
   * 收下别处已经读完的目录（当前目录换成别的时，它可能还是分栏左边的一列）；要不要留由下一次 `sync` 定。
   * 不经 `onChange` 交出去：调用方紧接着用 {@link snapshot} 连同新的当前目录一起写进状态，免得用旧状态同步时把它丢掉。
   */
  adopt(listing: Listing): void {
    if (listing.path === null || listing.status !== 'complete' || this.entries.has(listing.path)) {
      return;
    }
    this.entries.set(listing.path, { listing, cancellation: undefined });
  }

  /** 拿走一个已经读完的目录（它成了当前目录）；没读完的不给。跟 {@link adopt} 一样不经 `onChange`。 */
  take(path: string): Listing | undefined {
    const entry = this.entries.get(path);
    if (entry?.listing.status !== 'complete') {
      return undefined;
    }
    this.entries.delete(path);
    return entry.listing;
  }

  /**
   * 丢掉一个目录读到的东西（盘上的它变了）；还要它的话下一次 `sync` 重读。跟 {@link adopt} 一样不经 `onChange`。
   */
  drop(path: string): void {
    this.entries.get(path)?.cancellation?.cancel();
    this.entries.delete(path);
  }

  /** 现在读着、留着的全部目录。 */
  snapshot(): SideListingMap {
    const listings: Record<string, Listing> = {};
    for (const [path, entry] of this.entries) {
      listings[path] = entry.listing;
    }
    return listings;
  }

  /** 全部停下丢掉：换了电脑时。 */
  clear(): void {
    for (const entry of this.entries.values()) {
      entry.cancellation?.cancel();
    }
    this.entries.clear();
    this.publish();
  }

  private startLoading(path: string, needs: SideNeeds): void {
    const cancellation = childCancellation(this.instanceSignal);
    const loader = new DirectoryLoader({ fs: this.fs, logError: this.logError });
    const entry: SideEntry = { listing: { ...LOCATING, status: 'loading', path }, cancellation };
    this.entries.set(path, entry);
    // load 自己把失败写进状态，不会失败；被丢掉以后的进展不再交出去
    void loader.load(
      { hostId: needs.hostId, path, order: needs.order },
      {
        signal: cancellation.signal,
        onUpdate: (listing) => {
          entry.listing = listing;
          this.publish();
        },
      },
    );
  }

  private publish(): void {
    this.onChange(this.snapshot());
  }
}
