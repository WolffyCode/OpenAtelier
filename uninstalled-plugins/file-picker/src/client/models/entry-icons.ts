// 每一项的真实图标（需求 0070）：视图报上它此刻画着哪些项，这里合起来，缺的分批问后台。
// 一屏几十项一批问齐；同一档同时只有一批在路上，问完再看那时候画着的还缺哪些，滚得快时不会排起一长串
import {
  FS_ICONS_MAX,
  RemoteError,
  type CancelSignal,
  type Cancellation,
  type fsContract,
  type FsIconSize,
  type HostId,
  type ServiceProxy,
} from '@openatelier/sdk';
import { childCancellation } from './latest-only.ts';

const PNG_URL_PREFIX = 'data:image/png;base64,';

/**
 * 状态里的图标。`isAvailable` 为假时后台给不了（不是 Mac），界面都用线条图标。两档各一张表：路径到图的地址；
 * 拿不到的是 `null`（用线条图标），还没问到的不在表里（那一格先空着）。
 */
export interface IconTable {
  readonly isAvailable: boolean;
  readonly small: ReadonlyMap<string, string | null>;
  readonly large: ReadonlyMap<string, string | null>;
}

/** 还一个图标都没有。 */
export const NO_ICONS: IconTable = { isAvailable: true, small: new Map(), large: new Map() };

/** 两档图标的名字，写成常量用（界面里不写字面量）。 */
export const ICON_SIZE = { small: 'small', large: 'large' } as const satisfies {
  readonly [Size in FsIconSize]: Size;
};

/**
 * 一项的图标怎么画：真实图标的地址；`'glyph'` 用线条图标（后台给不了、这一项没拿到，或者还没建到盘上）；
 * `'pending'` 还在问，那一格先空着，到了直接出真实图标，不先闪一下线条图标。
 */
export type EntryImage = { readonly url: string } | 'glyph' | 'pending';

/** 从状态里的图标查一项该怎么画。 */
export function imageOf(table: IconTable, size: FsIconSize, path: string): EntryImage {
  if (!table.isAvailable) {
    return 'glyph';
  }
  const url = table[size].get(path);
  if (url === undefined) {
    return 'pending';
  }
  return url === null ? 'glyph' : { url };
}

/** 一处视图（列表、分栏的一列、预览……）此刻画着的项：哪一档、哪些路径；`paths` 是空的表示不画了。 */
export interface ShownIcons {
  readonly slot: string;
  readonly size: FsIconSize;
  readonly paths: readonly string[];
}

/** 一批图标问回来以后：每一项的图的地址，后台给不出的是 `null`。 */
function urlsOf(batch: {
  readonly images: readonly string[];
  readonly icons: readonly (number | null)[];
}): (string | null)[] {
  const urls = batch.images.map((image) => PNG_URL_PREFIX + image);
  return batch.icons.map((index) => (index === null ? null : (urls[index] ?? null)));
}

/**
 * 一个开着的选择器的图标：视图经 {@link show} 报上画着的项，缺的分批问 `hostId` 那台；问回来的经 `onChange` 交出整张表。
 * 换电脑时 {@link reset}；模型实例销毁时（`instanceSignal`）在路上的停下。
 */
export class EntryIcons {
  private readonly fs: ServiceProxy<typeof fsContract>;
  private readonly logError: (message: string, error: unknown) => void;
  private readonly instanceSignal: CancelSignal;
  private readonly onChange: (table: IconTable) => void;
  private readonly shown = new Map<string, ShownIcons>();
  private readonly inFlight = new Set<FsIconSize>();
  private table: IconTable = NO_ICONS;
  private cancellation: Cancellation;

  constructor(options: {
    readonly fs: ServiceProxy<typeof fsContract>;
    readonly logError: (message: string, error: unknown) => void;
    readonly instanceSignal: CancelSignal;
    readonly onChange: (table: IconTable) => void;
  }) {
    this.fs = options.fs;
    this.logError = options.logError;
    this.instanceSignal = options.instanceSignal;
    this.onChange = options.onChange;
    this.cancellation = childCancellation(this.instanceSignal);
  }

  /** 一处视图报上它此刻画着的项；缺图标的问 `hostId` 那台。 */
  show(hostId: HostId, shown: ShownIcons): void {
    if (shown.paths.length === 0) {
      this.shown.delete(shown.slot);
      return;
    }
    this.shown.set(shown.slot, shown);
    this.askMissing(hostId, shown.size);
  }

  /** 换了电脑：在路上的停下，记下的清掉，交出空表。 */
  reset(): void {
    this.cancellation.cancel();
    this.cancellation = childCancellation(this.instanceSignal);
    this.shown.clear();
    this.inFlight.clear();
    this.table = NO_ICONS;
    this.onChange(this.table);
  }

  /** 这一档画着、还没问过的路径，最多一批。 */
  private missing(size: FsIconSize): string[] {
    const known = this.table[size];
    const wanted = new Set<string>();
    for (const shown of this.shown.values()) {
      if (shown.size !== size) {
        continue;
      }
      for (const path of shown.paths) {
        if (!known.has(path)) {
          wanted.add(path);
        }
      }
    }
    return [...wanted].slice(0, FS_ICONS_MAX);
  }

  private askMissing(hostId: HostId, size: FsIconSize): void {
    const paths = this.missing(size);
    if (!this.table.isAvailable || this.inFlight.has(size) || paths.length === 0) {
      return;
    }
    this.inFlight.add(size);
    const { signal } = this.cancellation;
    void this.fs.call('icons', { hostId, paths, size }, { signal }).then(
      (batch) => {
        if (!signal.isCancelled) {
          this.record(size, paths, urlsOf(batch));
          this.askNext(hostId, size);
        }
      },
      (error: unknown) => {
        if (!signal.isCancelled) {
          this.fail(size, paths, error);
          this.askNext(hostId, size);
        }
      },
    );
  }

  private askNext(hostId: HostId, size: FsIconSize): void {
    this.inFlight.delete(size);
    this.askMissing(hostId, size);
  }

  private record(
    size: FsIconSize,
    paths: readonly string[],
    urls: readonly (string | null)[],
  ): void {
    const next = new Map(this.table[size]);
    paths.forEach((path, index) => next.set(path, urls[index] ?? null));
    this.table = { ...this.table, [size]: next };
    this.onChange(this.table);
  }

  /** 后台给不了图标时标明、不再问；别的错这一批记成没有图，不重试。 */
  private fail(size: FsIconSize, paths: readonly string[], error: unknown): void {
    if (error instanceof RemoteError && error.code === 'UNAVAILABLE') {
      this.table = { ...this.table, isAvailable: false };
      this.onChange(this.table);
      return;
    }
    this.logError('拿不到这一批的图标，先用线条图标', error);
    this.record(
      size,
      paths,
      paths.map(() => null),
    );
  }
}
