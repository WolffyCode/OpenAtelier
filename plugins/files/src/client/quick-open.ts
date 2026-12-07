// ⌘P（需求 0089）：整个应用的快捷键，不属于哪张卡。在最近得到焦点的那张目录树卡打开的文件夹里找，选中了打开到看文件的卡
// （⇧↩ 新卡片），再在那张目录树卡里展开上级、选中它（效果稿：照 VS Code 默认自动定位），记进最近打开的文件
import { defineOverlay, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { activeTreesOf } from './models/active-trees.ts';
import { FILE_SCENE } from './models/file-scene.ts';
import { quickOpenModel, quickOpenResultSchema } from './models/quick-open.ts';
import { recentFilesOf } from './models/recent-files.ts';
import { QuickOpenView } from './views/quick-open-view.tsx';

/** ⌘P 的弹层；开着时再按 ⌘P 往下挪一项（照 VS Code）。 */
export const quickOpenOverlay = defineOverlay({
  name: messages.ref('quickOpenName'),
  model: quickOpenModel,
  result: quickOpenResultSchema,
  views: { web: webView(QuickOpenView) },
  title: () => messages.ref('quickOpenName'),
  shortcuts: [
    {
      id: 'next',
      title: messages.ref('quickOpenName'),
      keys: ['Mod+P'],
      command: 'moveHot',
      input: { offset: 1 },
    },
  ],
});

/** 打开 ⌘P，选中了就打开那个文件、在目录树里定位它；关掉（Esc、点外面）什么都不做。 */
export async function openQuickOpen(ctx: Context): Promise<void> {
  const tree = activeTreesOf().current();
  const folder = tree?.folder ?? null;
  const recentFiles = folder === null ? [] : recentFilesOf().of(folder.path);
  const picked = await ctx.overlays.open(quickOpenOverlay, { folder, recentFiles });
  if (picked === null || tree === null) {
    return;
  }
  const { item, placement } = picked;
  const name = item.segments.at(-1)?.label ?? item.path;
  recentFilesOf().remember(tree.folder.path, item);
  await ctx.open.request({
    kind: FILE_SCENE,
    target: { hostId: tree.folder.hostId, path: item.path, name },
    placement,
  });
  tree.reveal(item);
}
