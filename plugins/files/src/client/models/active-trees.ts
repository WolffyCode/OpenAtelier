// 这一页上打开了文件夹的目录树卡，最近得到焦点的在前（需求 0090）：⌘P 搜最近用的那张卡的文件夹，打开以后在那张卡的树里
// 定位到它（效果稿：⌘P 搜「当前目录树打开的那个文件夹」）
import type { FsFoundItem } from '@openatelier/sdk';
import type { TreeFolder } from './tree-state.ts';

/**
 * 一张打开了文件夹的目录树卡：打开的文件夹（名字已经读到），和替 ⌘P 打开一个文件——由这张卡打开（打开服务认发起的页签，
 * 按它的跳转规则进看文件的卡），再在它的树里展开上级、选中、滚到眼前，记进最近打开的文件。
 */
export interface ActiveTree {
  readonly folder: TreeFolder & { readonly name: string };
  open(found: FsFoundItem, placement: 'rule' | 'new-card'): Promise<void>;
}

/** 这一页上的目录树卡：卡打开文件夹时登记、得到焦点时挪到最前、关了撤掉。 */
export interface ActiveTrees {
  put(owner: object, tree: ActiveTree): void;
  touch(owner: object): void;
  remove(owner: object): void;
  /** 最近得到焦点的那张；一张都没有时为 `null`。 */
  current(): ActiveTree | null;
}

function createActiveTrees(): ActiveTrees {
  // Map 按放进去的先后排，挪到最前就是删了再放
  const trees = new Map<object, ActiveTree>();
  return {
    put: (owner, tree) => {
      trees.set(owner, tree);
    },
    touch: (owner) => {
      const tree = trees.get(owner);
      if (tree !== undefined) {
        trees.delete(owner);
        trees.set(owner, tree);
      }
    },
    remove: (owner) => {
      trees.delete(owner);
    },
    current: () => [...trees.values()].at(-1) ?? null,
  };
}

const pageActiveTrees = createActiveTrees();

/** 这一页的目录树卡，所有卡和 ⌘P 共用一份。 */
export function activeTreesOf(): ActiveTrees {
  return pageActiveTrees;
}
