// 读文件夹、订它的变化：第一页先出，后面的接着读；只订看得见的展开着的文件夹，收起时退订、标成旧的，再展开先用旧的、同时重读
import {
  FS_PAGE_MAX,
  type FsEntry,
  type FsPage,
  type FsWatchEvent,
  type fsContract,
  type HostId,
  type ServiceProxy,
  type TopicHandle,
} from '@openatelier/sdk';
import {
  failedListing,
  LOADING_LISTING,
  withPage,
  withRemoval,
  withUpsert,
} from './listing-changes.ts';
import { failureOf } from './read-failure.ts';
import type { Listing } from './tree-rows.ts';

/** 读到的东西怎么交回给树：看、改一个文件夹读到的东西，以及根文件夹的名字（host 给的）。 */
export interface ReaderSink {
  /** 这个文件夹现在读到的东西。 */
  current(path: string): Listing | undefined;
  /** 按现在的样子改一个文件夹读到的东西；返回 `undefined` 表示不改。 */
  change(path: string, update: (listing: Listing | undefined) => Listing | undefined): void;
  /** 读到一个文件夹的第一页时，它在 host 上叫什么。 */
  named(path: string, name: string): void;
}

function lastLabelOf(page: FsPage): string | undefined {
  return page.segments.at(-1)?.label;
}

/** 一个文件夹：哪台电脑上的哪个路径。 */
interface FolderRef {
  readonly hostId: HostId;
  readonly path: string;
}

// 第一页用默认的小页，界面先画出来；后面的用大页（隐藏文件照样列，`.git` 这些由树自己去掉）
function pageRequestOf(folder: FolderRef, cursor: string | undefined) {
  const base = { hostId: folder.hostId, path: folder.path, showHidden: true };
  return cursor === undefined ? base : { ...base, cursor, limit: FS_PAGE_MAX };
}

/**
 * 一张目录树卡读文件夹、订变化的部分。同一个文件夹又要读时，前一次读到的不再交回（按第几次读认）。
 * 用完调 {@link FolderReader.dispose}：退订所有文件夹，还在读的不再交回。
 */
export class FolderReader {
  private readonly fs: ServiceProxy<typeof fsContract>;
  private readonly sink: ReaderSink;
  private readonly watches = new Map<string, TopicHandle>();
  private readonly readRounds = new Map<string, number>();
  private isDisposed = false;

  constructor(fs: ServiceProxy<typeof fsContract>, sink: ReaderSink) {
    this.fs = fs;
    this.sink = sink;
  }

  /**
   * 读一个文件夹。之前没读过、在读、读失败时一页一页交回；已经有读到的东西时先照旧显示，读完整个再一次换上，不会闪。
   */
  read(folder: FolderRef): void {
    const round = (this.readRounds.get(folder.path) ?? 0) + 1;
    this.readRounds.set(folder.path, round);
    const phase = this.sink.current(folder.path)?.phase;
    const hasShown = phase === 'ready' || phase === 'partial';
    if (!hasShown) {
      this.sink.change(folder.path, () => LOADING_LISTING);
    }
    void this.readPages(folder, { round, isProgressive: !hasShown });
  }

  /** 这个文件夹是不是正在读。 */
  isReading(path: string): boolean {
    return this.readRounds.has(path);
  }

  /** 只订这些文件夹的变化：新的订上，不在里面的退订并标成旧的。 */
  watchOnly(folders: readonly FolderRef[]): void {
    const wanted = new Set(folders.map((folder) => folder.path));
    for (const [path, handle] of this.watches) {
      if (!wanted.has(path)) {
        handle.close();
        this.watches.delete(path);
        this.sink.change(path, (listing) => listing && { ...listing, isStale: true });
      }
    }
    for (const folder of folders) {
      if (!this.watches.has(folder.path)) {
        this.watches.set(folder.path, this.watch(folder));
      }
    }
  }

  /** 退订所有文件夹，还在读的不再交回。 */
  dispose(): void {
    this.isDisposed = true;
    for (const handle of this.watches.values()) {
      handle.close();
    }
    this.watches.clear();
    this.readRounds.clear();
  }

  private isCurrent(path: string, round: number): boolean {
    return !this.isDisposed && this.readRounds.get(path) === round;
  }

  private async readPages(
    folder: FolderRef,
    read: { readonly round: number; readonly isProgressive: boolean },
  ): Promise<void> {
    let entries: readonly FsEntry[] = [];
    let cursor: string | undefined;
    try {
      do {
        const page = await this.fs.call('list', pageRequestOf(folder, cursor));
        if (!this.isCurrent(folder.path, read.round)) {
          return;
        }
        this.nameOnce(folder.path, page, cursor);
        cursor = page.nextCursor ?? undefined;
        const listing = withPage(entries, { entries: page.entries, isLast: cursor === undefined });
        entries = listing.entries;
        if (read.isProgressive || listing.phase === 'ready') {
          this.sink.change(folder.path, () => listing);
        }
      } while (cursor !== undefined);
    } catch (error) {
      if (this.isCurrent(folder.path, read.round)) {
        this.sink.change(folder.path, () => failedListing(failureOf(error)));
      }
    } finally {
      if (this.isCurrent(folder.path, read.round)) {
        this.readRounds.delete(folder.path);
      }
    }
  }

  private nameOnce(path: string, page: FsPage, cursor: string | undefined): void {
    const label = lastLabelOf(page);
    if (cursor === undefined && label !== undefined) {
      this.sink.named(path, label);
    }
  }

  private watch(folder: FolderRef): TopicHandle {
    return this.fs.watch('watchDir', folder, {
      onOpening: () => undefined,
      onEvent: (event) => this.apply(folder, event),
      onClosed: (error) => {
        if (error !== undefined) {
          this.sink.change(folder.path, () => failedListing(failureOf(error)));
        }
      },
    });
  }

  private apply(folder: FolderRef, event: FsWatchEvent): void {
    if (event.kind === 'reset') {
      this.read(folder);
      return;
    }
    this.sink.change(folder.path, (listing) => {
      if (listing === undefined) {
        return undefined;
      }
      return event.kind === 'upsert'
        ? withUpsert(listing, event.entry)
        : withRemoval(listing, event.path);
    });
  }
}
