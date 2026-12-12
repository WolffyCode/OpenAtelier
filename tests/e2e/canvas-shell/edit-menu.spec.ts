import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 这里只开菜单、全选，不点剪切、拷贝、粘贴：有的浏览器在 Mac 上用的是系统的剪贴板，测试不该动用户剪贴板里的东西

test.describe('编辑菜单（需求 0077）', () => {
  test('在便签的文字框里右键：出编辑菜单；选「全选」，框里的字全选上', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 388, h: 308 });
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    await workbench.fillWithoutScrolling(textbox, '第一行\n第二行');
    await textbox.click({ ...WITHOUT_SCROLLING, button: 'right' });
    const menu = page.getByRole('menu', { name: '编辑' });
    await expect(menu.getByRole('menuitem')).toHaveText([
      /^撤销/u,
      /^重做/u,
      /^剪切/u,
      /^拷贝/u,
      /^粘贴/u,
      /^全选/u,
    ]);
    await menu.getByRole('menuitem', { name: /^全选/u }).click(WITHOUT_SCROLLING);
    await expect(menu).toHaveCount(0);
    const selected = await textbox.evaluate((element) => {
      if (!(element instanceof HTMLTextAreaElement)) {
        return null;
      }
      return element.value.slice(element.selectionStart, element.selectionEnd);
    });
    expect(selected).toBe('第一行\n第二行');
  });

  test('先选中卡里不能改的字再右键：只有「拷贝」', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const counter = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 388, h: 308 });
    const output = workbench.card(counter.cardId).getByRole('status', { name: '计数器' });
    await output.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
    });
    await output.click({ ...WITHOUT_SCROLLING, button: 'right' });
    const menu = page.getByRole('menu', { name: '编辑' });
    await expect(menu.getByRole('menuitem')).toHaveText([/^拷贝/u]);
  });
});
