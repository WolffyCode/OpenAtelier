// 一个文件夹读到的东西怎么变：读到一页、盘上加了改了一项、少了一项
import type { FsEntry } from '@openatelier/sdk';
import type { ReadFailure } from './read-failure.ts';
import { isFolderEntry, isShownEntry, type Listing } from './tree-rows.ts';

// 跟 host 的默认排序一样：文件夹在前，名字不分大小写、数字按数值比（`file2` 在 `file10` 前面）
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const NOT_FOUND = -1;

/** 还没读到任何东西的文件夹。 */
export const LOADING_LISTING: Listing = {
  entries: [],
  phase: 'loading',
  failure: null,
  isStale: false,
};

function compareEntries(left: FsEntry, right: FsEntry): number {
  const byKind = Number(isFolderEntry(right)) - Number(isFolderEntry(left));
  if (byKind !== 0) {
    return byKind;
  }
  return NAME_COLLATOR.compare(left.name.normalize('NFC'), right.name.normalize('NFC'));
}

/** 读到的一页接在后面；`isLast` 时读完了。不显示的项（`.git` 这些）去掉。 */
export function withPage(
  entries: readonly FsEntry[],
  page: { readonly entries: readonly FsEntry[]; readonly isLast: boolean },
): Listing {
  return {
    entries: [...entries, ...page.entries.filter(isShownEntry)],
    phase: page.isLast ? 'ready' : 'partial',
    failure: null,
    isStale: false,
  };
}

/** 盘上加了或者变了一项：已经有同一个路径的就换掉，没有就按排序插到对的位置。 */
export function withUpsert(listing: Listing, entry: FsEntry): Listing {
  if (!isShownEntry(entry)) {
    return listing;
  }
  const rest = listing.entries.filter((each) => each.path !== entry.path);
  const insertAt = rest.findIndex((each) => compareEntries(entry, each) < 0);
  const entries =
    insertAt === NOT_FOUND
      ? [...rest, entry]
      : [...rest.slice(0, insertAt), entry, ...rest.slice(insertAt)];
  return { ...listing, entries };
}

/** 盘上少了一项。 */
export function withRemoval(listing: Listing, path: string): Listing {
  const entries = listing.entries.filter((each) => each.path !== path);
  return entries.length === listing.entries.length ? listing : { ...listing, entries };
}

/** 读失败。 */
export function failedListing(failure: ReadFailure): Listing {
  return { entries: [], phase: 'failed', failure, isStale: false };
}
