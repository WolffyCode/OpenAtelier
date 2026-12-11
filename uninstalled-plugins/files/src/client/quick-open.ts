// ⌘P（需求 0092）：整个应用的快捷键，不属于哪张卡。在最近得到焦点的那张目录树卡打开的文件夹里找，选中了由那张卡打开到
// 看文件的卡（⇧↩ 新卡片），在它的树里展开上级、选中（效果稿：照 VS Code 默认自动定位），记进最近打开的文件
import { defineOverlay, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { activeTreesOf } from './models/active-trees.ts';
import { quickOpenModel, quickOpenResultSchema } from './models/quick-open.ts';
import { recentFilesState } from '../shared/index.ts';
import { recentFilesIn } from './models/recent-files.ts';
import { QuickOpenView } from './views/quick-open-view.tsx';

/** ⌘P 这条全局快捷键的 id（类型 id 的写法；外壳存用户改的键时按 `shell:` 加它）。 */
export const QUICK_OPEN_SHORTCUT_ID = 'openatelier.files/quick-open';

/** ⌘P 的默认键；弹层开着时同一个键是往下挪一项。 */
export const QUICK_OPEN_KEYS = ['Mod+P'];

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
      keys: QUICK_OPEN_KEYS,
      command: 'moveHot',
      input: { offset: 1 },
    },
  ],
});

/** 打开 ⌘P，选中了就打开那个文件、在目录树里定位它；关掉（Esc、点外面）什么都不做。 */
export async function openQuickOpen(ctx: Context): Promise<void> {
  const tree = activeTreesOf().current();
  const folder = tree?.folder ?? null;
  const recentFiles =
    folder === null ? [] : recentFilesIn(ctx.state.get(recentFilesState), folder.path);
  const picked = await ctx.overlays.open(quickOpenOverlay, { folder, recentFiles });
  if (picked === null || tree === null) {
    return;
  }
  // 打开服务认发起的页签，插件这一层发不了：交给那张目录树卡按它的跳转规则打开
  await tree.open(picked.item, picked.placement);
}
