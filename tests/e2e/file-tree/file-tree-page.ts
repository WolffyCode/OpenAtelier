// 目录树端到端共用（需求 0074）：连真 host（只装示例插件，文件服务是 host-core 自带的），开一张目录树卡、打开一个文件夹
import { realpath } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { installPointerLog } from '../canvas-shell/synced-mouse.ts';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { connectHost } from '../file-picker/picker-page.ts';

const TREE_CARD = 'openatelier.files/tree';
// 看文件的组件 id（就是它模型的 type）
const TEXT_FILE_COMPONENT = 'openatelier.files/text';

/** 页面上的一张目录树卡。 */
export interface FileTreeCard {
  readonly cardId: string;
  readonly tabId: string;
  readonly card: Locator;
  /** 树的滚动区（`role=tree`）。 */
  readonly tree: Locator;
}

/** 测目录树用的页面：在 `WorkbenchPage` 上加连 host、开树、打开文件夹、找行。 */
export class FileTreePage extends WorkbenchPage {
  private readonly host: HostProcess;

  constructor(page: Page, host: HostProcess) {
    super(page);
    this.host = host;
  }

  /** 打开测试构建的页面（装上指针事件的记录，按坐标点右键要它）、接上 host。 */
  async connect(): Promise<void> {
    await installPointerLog(this.page);
    await connectHost(this.page, this.host);
  }

  /** 新开一张目录树卡；给了文件夹就打开它，等第一屏出来。 */
  async openTree(folder?: string): Promise<FileTreeCard> {
    const { cardId, tabId } = await this.createCard(TREE_CARD);
    const card = this.card(cardId);
    const opened = { cardId, tabId, card, tree: card.getByRole('tree') };
    if (folder !== undefined) {
      await this.openFolder(opened, folder);
    }
    return opened;
  }

  /** 在这张卡里打开一个文件夹（经模型命令，跟选择器选好以后走同一条路）。 */
  async openFolder(tree: FileTreeCard, folder: string): Promise<void> {
    // macOS 的临时目录经 /var 链到 /private/var，host 回的是解析过的路径
    await this.dispatchTab(tree.tabId, 'openFolder', { path: await realpath(folder) });
  }

  /** 树里名字是 `name` 的那一行。 */
  row(tree: FileTreeCard, name: string): Locator {
    return tree.tree.getByRole('treeitem', { name, exact: true });
  }

  /** 画好的行的名字，从上到下。 */
  async rowNames(tree: FileTreeCard): Promise<string[]> {
    return tree.tree.getByRole('treeitem').allTextContents();
  }

  /** 等画好的行正好是这些名字。 */
  async expectRows(tree: FileTreeCard, names: readonly string[]): Promise<void> {
    await expect(tree.tree.getByRole('treeitem')).toHaveText([...names]);
  }

  /** 把存储里还没写下去的写完，刷新页面前用。 */
  async flushStorage(): Promise<void> {
    await this.page.evaluate(() => globalThis.openatelierTest?.storage.flush());
  }

  /** 画布上开着的看文件的页签：在哪张卡、页签 id。 */
  async textFileTabs(): Promise<{ readonly cardId: string; readonly tabId: string }[]> {
    const canvas = await this.canvas();
    return canvas.cards.flatMap((card) =>
      card.tabs.flatMap((tab) =>
        tab.kind === 'content' && tab.component === TEXT_FILE_COMPONENT
          ? [{ cardId: card.id, tabId: tab.id }]
          : [],
      ),
    );
  }
}
