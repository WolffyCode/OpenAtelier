import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';
import plugin from './plugin.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('boolean-naming', plugin.rules['boolean-naming'], {
  valid: [
    'const isOpen = true;',
    'const hasChildren = items.length > 0;',
    'const IS_DEV = false;',
    'const canEdit: boolean = check();',
    'function toggle(shouldNotify: boolean) {}',
    'class Card { isPinned = false; }',
    'interface Tab { isDirty: boolean; }',
    'const count = items.length;',
    'const _unused = true;',
  ],
  invalid: [
    { code: 'const open = true;', errors: 1 },
    { code: 'const flag = a === b;', errors: 1 },
    { code: 'const ready: boolean = check();', errors: 1 },
    { code: 'const visible = !hidden;', errors: 1 },
    { code: 'const enabled = Boolean(value);', errors: 1 },
    { code: 'function toggle(notify: boolean) {}', errors: 1 },
    { code: 'const run = (force: boolean) => force;', errors: 1 },
    { code: 'class Card { pinned = false; }', errors: 1 },
    { code: 'interface Tab { dirty: boolean; }', errors: 1 },
  ],
});

tester.run('catch-must-handle', plugin.rules['catch-must-handle'], {
  valid: [
    'try { run(); } catch (error) { throw new Error("failed", { cause: error }); }',
    'try { run(); } catch (error) { logger.warn(error); }',
    'try { run(); } catch (error) { return { ok: false, error }; }',
    'try { run(); } catch { /* 文件不存在就用默认值，下一次写入会建出来 */ }',
    'try { run(); } catch ({ message }) { report(message); }',
    'try { run(); } catch { throw new Error("failed"); }',
    {
      code: 'try { run(); } catch (error) { schedule(() => report(error)); }',
      name: '在嵌套函数里用到错误也算用了',
    },
  ],
  invalid: [
    { code: 'try { run(); } catch (error) {}', errors: 1 },
    { code: 'try { run(); } catch {}', errors: 1 },
    { code: 'try { run(); } catch (error) { retry(); }', errors: 1 },
    {
      code: 'try { run(); } catch { schedule(() => { throw new Error("x"); }); }',
      errors: 1,
      name: '嵌套函数里的 throw 不算往上抛',
    },
  ],
});

tester.run('no-unknown-cast', plugin.rules['no-unknown-cast'], {
  valid: ['const value = input as string;', 'const value: unknown = input;'],
  invalid: [
    { code: 'const value = input as unknown as Card;', errors: 1 },
    { code: 'const value = <Card>(<unknown>input);', errors: 1 },
  ],
});

tester.run('require-export-jsdoc', plugin.rules['require-export-jsdoc'], {
  valid: [
    '/** 打开一张卡片。 */\nexport function openCard() {}',
    '/** 卡片的 id。 */\nexport type CardId = string;',
    "export { openCard } from './open.ts';",
    "export * from './open.ts';",
  ],
  invalid: [
    { code: 'export function openCard() {}', errors: 1 },
    { code: '// 普通注释不算\nexport const LIMIT = 3;', errors: 1 },
    { code: 'export default function openCard() {}', errors: 1 },
  ],
});

tester.run('e2e-no-auto-scroll', plugin.rules['e2e-no-auto-scroll'], {
  valid: [
    'await card.getByRole("button").click(WITHOUT_SCROLLING);',
    'await header.dblclick(WITHOUT_SCROLLING);',
    'await textbox.click({ ...WITHOUT_SCROLLING, button: "right" });',
    'await tile.hover({ scroll: "none" });',
    'await source.dragTo(target, WITHOUT_SCROLLING);',
    'await checkbox.setChecked(true, WITHOUT_SCROLLING);',
    'await page.dragAndDrop("#a", "#b", WITHOUT_SCROLLING);',
    { code: 'await page.mouse.click(10, 20);', name: '按坐标点不会滚' },
    { code: 'await mouse.dblclick(10, 20);', name: '解构出来的 mouse 也一样' },
    { code: 'await page.touchscreen.tap(10, 20);', name: '触屏按坐标也不滚' },
    { code: 'await page.keyboard.press("Escape");', name: '直接发按键不碰元素' },
    { code: 'await keyboard.insertText("草稿");', name: '解构出来的 keyboard 也一样' },
    {
      code: 'await field.evaluate((element) => element.focus({ preventScroll: true }));',
      name: 'DOM 的 focus 关掉了滚动',
    },
    { code: 'message.type();', name: 'type 跟 ConsoleMessage.type() 撞名，不收' },
    {
      code: 'await app.evaluate(({ app: electronApp }) => electronApp.focus({ steal: true }));',
      name: 'Electron 主进程激活整个应用，不碰页面元素',
    },
  ],
  invalid: [
    { code: 'await card.getByRole("button").click();', errors: 1 },
    { code: 'await handle.dblclick();', errors: 1 },
    { code: 'await tile.hover();', errors: 1 },
    { code: 'await textbox.click({ button: "right" });', errors: 1 },
    { code: 'await tile.hover({ scroll: "auto" });', errors: 1 },
    { code: 'await source.dragTo(target);', errors: 1 },
    { code: 'await page.click("#save");', errors: 1 },
    { code: 'await checkbox.check({ force: true });', errors: 1 },
    { code: 'await button.click(options);', errors: 1, name: '传进来的选项看不出关没关滚动' },
    { code: 'await textbox.fill("草稿");', errors: 1 },
    { code: 'await field.press("Enter");', errors: 1 },
    { code: 'await field.pressSequentially("abc");', errors: 1 },
    { code: 'await field.focus();', errors: 1 },
    { code: 'await field.focus({ steal: false });', errors: 1, name: 'steal 不是 true 照样拦' },
    { code: 'await field.scrollIntoViewIfNeeded();', errors: 1 },
    {
      code: 'await field.evaluate((element) => element.focus());',
      errors: 1,
      name: 'DOM 的 focus 不带 preventScroll 也会滚',
    },
  ],
});

tester.run('e2e-synced-pointer', plugin.rules['e2e-synced-pointer'], {
  valid: [
    'await workbench.mouse.move(10, 20);',
    'await this.mouse.down();',
    'await page.keyboard.press("Escape");',
    { code: 'const area = page.mouseArea;', name: '只认 mouse 这个名字' },
  ],
  invalid: [
    { code: 'await page.mouse.move(10, 20);', errors: 1 },
    { code: 'await this.page.mouse.down();', errors: 1 },
    { code: 'await workbench.page.mouse.click(1, 2);', errors: 1 },
    { code: 'const { mouse } = page; const raw = page.mouse;', errors: 1 },
  ],
});
