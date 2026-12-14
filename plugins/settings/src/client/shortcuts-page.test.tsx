// 「系统 › 快捷键」（需求 0052、0081，0292 换成一层、在键帽上原地改）：测试页面上的真工作台，装正式的设置插件
import { settingsScrollerOf } from '@openatelier/ui';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { searchBox, settingsRegion } from './page/settings-testing.tsx';
import {
  editShortcut,
  expectSettingsTip,
  isFlashing,
  openSettings,
  openShortcuts,
  record,
  shortcutKeys,
  shortcutsLayer,
} from './system-tabs-testing.ts';

const OPEN_SETTINGS = '打开设置，再按一次回来';
const NEXT_CARD = '下一张卡';
const FULL_SCREEN = '全屏';
const NEW_CARD_RIGHT = '在右边插一张卡';
const CLOSE_TAB = '关页签';
const SETTINGS_BACK = '在设置里回上一层';
const RECORDING = '按下新的组合键';
const SETTINGS_ROW = '[data-settings-row]';
// 设置面板窄到原来会把「全屏」的键帽挤到第二行
const NARROW_WINDOW = { width: 760, height: 652 } as const;

function index() {
  return shortcutsLayer().getByRole('navigation', { name: '快捷键分组' });
}

function filterBox() {
  return shortcutsLayer().getByRole('textbox', { name: '过滤快捷键' });
}

/** 这一页上露出来的快捷键名字（有键帽那一组的），按先后。 */
function shownShortcutTitles(): string[] {
  const groups = shortcutsLayer()
    .getByRole('group', { name: /^「.+」的键$/ })
    .elements();
  return groups.map(
    (group) => /^「(.+)」的键$/.exec(group.getAttribute('aria-label') ?? '')?.[1] ?? '',
  );
}

/** 一条那一行改没改过（左边蓝线）。 */
function isRowChanged(title: string): boolean {
  return (
    shortcutKeys(title).element().closest(SETTINGS_ROW)?.getAttribute('data-changed') === 'true'
  );
}

/** 快捷键页前 10 行的位置和大小（取整到 0.1 像素）。 */
function rowBoxes(): string[] {
  const rows = [...shortcutsLayer().element().querySelectorAll(SETTINGS_ROW)].slice(0, 10);
  return rows.map((row) => {
    const box = row.getBoundingClientRect();
    return [box.top, box.height, box.width].map((value) => value.toFixed(1)).join(',');
  });
}

/** 一个元素的左、上、宽、高（取整到 0.1 像素）。 */
function boxOf(element: Element): string {
  const box = element.getBoundingClientRect();
  return [box.left, box.top, box.width, box.height].map((value) => value.toFixed(1)).join(',');
}

/** 一条正在录的蓝框。 */
function recorderOf(title: string): Element {
  const box = shortcutKeys(title).element().querySelector('[data-shortcut-editing]');
  if (box === null) {
    throw new Error(`「${title}」没有在录`);
  }
  return box;
}

describe('「快捷键」只有一层（需求 0292）', () => {
  test('左边索引写各处和条数，右边一组组列完、按什么时候管用分小节；设置自己的「回上一层 ⌘[」列着，最后是手势', async () => {
    await openSettings();
    await openShortcuts();
    const entries = index().getByRole('button').elements();
    expect(entries.map((entry) => entry.textContent)).toEqual([
      expect.stringMatching(/^外壳\d+$/),
      '手势和滚轮5',
    ]);
    const sections = shortcutsLayer().getByRole('heading', { level: 3 }).elements();
    expect(sections.map((heading) => heading.textContent)).toEqual([
      '在哪都有效',
      '焦点在卡上时有效',
      '设置开着时有效',
    ]);
    await expect.element(shortcutKeys(SETTINGS_BACK)).toHaveTextContent('⌘[');
    await expect.element(shortcutKeys('上一张卡')).toHaveTextContent('⌘[');
    await expect.element(shortcutsLayer().getByText('从命令登记表读')).toBeVisible();
    await expect.element(shortcutsLayer().getByText('⌘ + 拖')).toBeInTheDocument();
    await expect.element(shortcutsLayer().getByText('只列出来，不能改')).toBeInTheDocument();
  });

  test('外壳列出 0198 补的键：每个键一个键帽，几个之间写「或」', async () => {
    await openSettings();
    await openShortcuts();
    await expect.element(shortcutKeys('重新打开刚关的页签或卡')).toHaveTextContent('⇧⌘T');
    await expect.element(shortcutKeys('关掉整张卡')).toHaveTextContent('⇧⌘W');
    await expect.element(shortcutKeys('下一个页签')).toHaveTextContent('⌃⇥');
    await expect.element(shortcutKeys('上一个页签')).toHaveTextContent('⌃⇧⇥');
    await expect.element(shortcutKeys('切到第 1 张画布')).toHaveTextContent('⌘1');
    await expect.element(shortcutKeys('切到第 8 张画布')).toHaveTextContent('⌘8');
    await expect.element(shortcutKeys('切到最后一张画布')).toHaveTextContent('⌘9');
    await expect.element(shortcutKeys('全屏')).toHaveTextContent('⌘↩或⌃⌘F');
    const caps = shortcutKeys('关掉整张卡').element().querySelectorAll('kbd');
    expect([...caps].map((cap) => cap.textContent)).toEqual(['⇧', '⌘', 'W']);
  });

  test('点索引滚到那一组、它亮着；再点外壳回到外壳', async () => {
    await openSettings();
    await openShortcuts();
    const shell = index().getByRole('button', { name: /^外壳/ });
    const gestures = index().getByRole('button', { name: /^手势和滚轮/ });
    await expect.element(shell).toHaveAttribute('aria-current', 'true');
    await userEvent.click(gestures);
    await expect.element(shortcutsLayer().getByText('中键拖')).toBeInViewport();
    await expect.element(gestures).toHaveAttribute('aria-current', 'true');
    await expect.element(shell).toHaveAttribute('aria-current', 'false');
    await userEvent.click(shell);
    await expect.element(shell).toHaveAttribute('aria-current', 'true');
  });

  test('不点索引、只滚这一层：索引跟着亮当前那一组（0292 一审 S3）', async () => {
    await openSettings();
    await openShortcuts();
    const shell = index().getByRole('button', { name: /^外壳/ });
    const gestures = index().getByRole('button', { name: /^手势和滚轮/ });
    const gestureLine = shortcutsLayer().getByText('中键拖').element();
    const scroller = settingsScrollerOf(gestureLine);
    if (scroller === null) {
      throw new Error('快捷键这一层没有在滚的框');
    }
    scroller.scrollTop = scroller.scrollHeight;
    await expect.element(gestures).toHaveAttribute('aria-current', 'true');
    await expect.element(shell).toHaveAttribute('aria-current', 'false');
    scroller.scrollTop = 0;
    await expect.element(shell).toHaveAttribute('aria-current', 'true');
  });

  test('按键搜：⌘W、cmd w 都搜到「关页签」，↩ 开到这一层、那一条露出来亮一下；页里的过滤清掉', async () => {
    await openSettings();
    await openShortcuts();
    await userEvent.fill(filterBox(), '全屏');
    await userEvent.fill(searchBox, 'cmd w');
    const hits = page.getByRole('region', { name: '搜索结果' }).getByRole('button');
    await expect
      .poll(() => hits.elements().map((hit) => hit.textContent))
      .toEqual([expect.stringContaining(CLOSE_TAB), expect.stringContaining('关掉整张卡')]);
    await userEvent.fill(searchBox, '⌘W');
    await expect.element(hits.first()).toMatchTextContent(/^关页签/);
    await userEvent.keyboard('{Enter}');
    await expect.element(shortcutKeys(CLOSE_TAB)).toBeInViewport();
    await expect.poll(() => isFlashing(shortcutKeys(CLOSE_TAB).element())).toBe(true);
    await expect.element(filterBox()).toHaveValue('');
    await expect.element(shortcutKeys('全屏')).toBeInTheDocument();
  });
});

describe('页里过滤、按键找（需求 0292：只滤这一页）', () => {
  test('按名字滤、写成组合键按键一个不差地滤；没有的说一句、提示能按键找', async () => {
    await openSettings();
    await openShortcuts();
    await userEvent.fill(filterBox(), '页签');
    await expect
      .poll(shownShortcutTitles)
      .toEqual(['重新打开刚关的页签或卡', '新页签', CLOSE_TAB, '下一个页签', '上一个页签']);
    await expect.element(shortcutsLayer().getByText('中键拖')).not.toBeInTheDocument();
    await userEvent.fill(filterBox(), 'cmd w');
    await expect.poll(shownShortcutTitles).toEqual([CLOSE_TAB]);
    await userEvent.fill(filterBox(), '没有这个');
    await expect.element(shortcutsLayer().getByText('没有叫「没有这个」的快捷键')).toBeVisible();
    await expect
      .element(shortcutsLayer().getByText('也可以点「按键找」，直接按下组合键。'))
      .toBeVisible();
    await expect.element(settingsRegion).toBeVisible();
  });

  test('按键找：按下组合键只列用它的；按下的不触发原来的事；「不按键找了」回来', async () => {
    await openSettings();
    await openShortcuts();
    await userEvent.click(shortcutsLayer().getByRole('button', { name: '按键找' }));
    await expect.element(shortcutsLayer().getByText('按下要找的组合键…')).toBeVisible();
    // ⌘, 本来是关上设置：按键找时只是找
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.poll(shownShortcutTitles).toEqual([OPEN_SETTINGS]);
    await expect.element(settingsRegion).toBeVisible();
    await userEvent.click(shortcutsLayer().getByRole('button', { name: '不按键找了' }));
    await expect.element(filterBox()).toHaveValue('');
    await expect.element(shortcutKeys('全屏')).toBeInTheDocument();
  });

  test('按键找时按 Esc：不找了，回到按名字滤，设置还开着（0292 一审 S3）', async () => {
    await openSettings();
    await openShortcuts();
    await userEvent.click(shortcutsLayer().getByRole('button', { name: '按键找' }));
    await expect.element(shortcutsLayer().getByText('按下要找的组合键…')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(shortcutsLayer().getByText('按下要找的组合键…')).not.toBeInTheDocument();
    await expect.element(filterBox()).toHaveValue('');
    await expect.element(shortcutKeys('全屏')).toBeInTheDocument();
    await expect.element(settingsRegion).toBeVisible();
  });
});

describe('在键帽上原地改（需求 0292）', () => {
  test('点键帽换掉它：马上管用，按钮提示上的字跟着变；改过的蓝线、索引的点、「改过 1 条」都出来', async () => {
    await openSettings();
    await openShortcuts();
    await editShortcut(OPEN_SETTINGS, '⌘,');
    await expect
      .element(shortcutsLayer().getByText('按下新的组合键换掉它 · Esc 取消 · ⌫ 去掉这个键'))
      .toBeVisible();
    // 按着修饰键时先显示按着的
    await userEvent.keyboard('{Meta>}{Shift>}');
    await expect.element(shortcutKeys(OPEN_SETTINGS)).toMatchTextContent(/⇧⌘$/);
    await userEvent.keyboard('{/Shift}j{/Meta}');
    await expect.element(shortcutKeys(OPEN_SETTINGS)).toHaveTextContent('⌘J');
    await expectSettingsTip('设置 ⌘J');
    expect(isRowChanged(OPEN_SETTINGS)).toBe(true);
    await expect.element(index().getByRole('img', { name: '有改过的' })).toBeVisible();
    await expect.element(shortcutsLayer().getByText('改过 1 条')).toBeVisible();

    await userEvent.keyboard('{Meta>}j{/Meta}');
    await expect.element(settingsRegion).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}j{/Meta}');
    await expect.element(settingsRegion).toBeVisible();
  });

  test('「＋」再加一个键，几个之间写「或」；录到这一条已经有的键什么都不变', async () => {
    const { testPage } = await openSettings();
    await openShortcuts();
    await editShortcut(OPEN_SETTINGS);
    await expect.element(shortcutsLayer().getByText('按下要加的组合键 · Esc 取消')).toBeVisible();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(shortcutKeys(OPEN_SETTINGS).getByText(RECORDING)).not.toBeInTheDocument();
    expect(testPage.config.updates).toEqual([]);
    await record(OPEN_SETTINGS, '{Meta>}j{/Meta}');
    await expect.element(shortcutKeys(OPEN_SETTINGS)).toHaveTextContent('⌘,或⌘J');
    await expectSettingsTip('设置 ⌘,');
  });

  test('⌫ 去掉这个键，去光了写「不用」；行前的「恢复默认」提示写默认键，点了回来', async () => {
    await openSettings();
    await openShortcuts();
    await expectSettingsTip('设置 ⌘,');
    await record(OPEN_SETTINGS, '{Backspace}', '⌘,');
    await expect.element(shortcutKeys(OPEN_SETTINGS)).toHaveTextContent('不用');
    await expectSettingsTip('设置');
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsRegion).toBeVisible();
    const reset = shortcutsLayer().getByRole('button', { name: '恢复默认', exact: true });
    await expect.element(reset).toHaveAttribute('title', '恢复默认：⌘,');
    await userEvent.click(reset);
    await expectSettingsTip('设置 ⌘,');
    await expect.element(reset).not.toBeInTheDocument();
  });

  test('Esc 不改了：蓝框收起、键帽回原样、焦点回到键帽上；点别处也是', async () => {
    const { testPage } = await openSettings();
    await openShortcuts();
    await record(NEXT_CARD, '{Escape}', '⌘]');
    await expect.element(shortcutKeys(NEXT_CARD)).toHaveTextContent('⌘]');
    const keyCap = shortcutKeys(NEXT_CARD).getByRole('button', { name: '改「下一张卡」的 ⌘]' });
    await expect.element(keyCap).toHaveFocus();
    await editShortcut(NEXT_CARD, '⌘]');
    await userEvent.click(index().getByRole('button', { name: /^外壳/ }));
    await expect.element(shortcutKeys(NEXT_CARD).getByText(RECORDING)).not.toBeInTheDocument();
    expect(testPage.config.updates).toEqual([]);
  });

  test('改「在设置里回上一层」的 ⌘[：跟画布的「上一张卡」同键不同层，不说重了（0292 一审 M1）', async () => {
    await openSettings();
    await openShortcuts();
    await editShortcut(SETTINGS_BACK, '⌘[');
    await expect.element(shortcutKeys(SETTINGS_BACK).getByText(RECORDING)).toBeVisible();
    await expect.element(shortcutsLayer().getByText(/重了/)).not.toBeInTheDocument();
  });

  test('撞了：名字下面一行问三选一，「拿过来」的悬停提示说后果；「换一个键」回到蓝框、不动别人，「取消」收起，「拿过来」两条一起改', async () => {
    await openSettings();
    await openShortcuts();
    await record(NEXT_CARD, '{Meta>}d{/Meta}', '⌘]');
    const question = shortcutsLayer().getByRole('alert');
    await expect.element(question).toMatchTextContent('⌘D 已经是「在右边插一张卡」的键');
    // 拿过来的后果写在「拿过来」的悬停提示里（0304：不另占一行）
    await expect
      .element(question.getByRole('button', { name: '拿过来' }))
      .toHaveAttribute('title', '拿过来以后「在右边插一张卡」就没有 ⌘D 了，它会变成不用快捷键。');

    await userEvent.click(question.getByRole('button', { name: '换一个键' }));
    await expect.element(question).not.toBeInTheDocument();
    await expect.element(shortcutKeys(NEXT_CARD).getByText(RECORDING)).toBeVisible();
    await expect.element(shortcutKeys(NEW_CARD_RIGHT)).toHaveTextContent('⌘D');

    await userEvent.keyboard('{Meta>}d{/Meta}');
    await userEvent.click(question.getByRole('button', { name: '取消' }));
    await expect.element(question).not.toBeInTheDocument();
    await expect.element(shortcutKeys(NEXT_CARD)).toHaveTextContent('⌘]');

    await record(NEXT_CARD, '{Meta>}d{/Meta}', '⌘]');
    await userEvent.keyboard('{Escape}');
    await expect.element(question).not.toBeInTheDocument();

    await record(NEXT_CARD, '{Meta>}d{/Meta}', '⌘]');
    await userEvent.click(question.getByRole('button', { name: '拿过来' }));
    await expect.element(shortcutKeys(NEXT_CARD)).toHaveTextContent('⌘D');
    await expect.element(shortcutKeys(NEW_CARD_RIGHT)).toHaveTextContent('不用');
  });

  test('撞上的那一条还有别的键：后果只说它没了这个键（0292 一审 S3）', async () => {
    await openSettings();
    await openShortcuts();
    await record(OPEN_SETTINGS, '{Meta>}={/Meta}', '⌘,');
    await expect
      .element(shortcutsLayer().getByRole('alert'))
      .toMatchTextContent('⌘= 已经是「画布放大一档」的键');
    await expect
      .element(shortcutsLayer().getByRole('button', { name: '拿过来' }))
      .toHaveAttribute('title', '拿过来以后「画布放大一档」就没有 ⌘= 了。');
  });

  test('不让用的红字说为什么，蓝框不收、接着录', async () => {
    const { testPage } = await openSettings();
    await openShortcuts();
    await record(NEXT_CARD, 'j', '⌘]');
    await expect.element(shortcutsLayer().getByRole('alert')).toMatchTextContent('要带 ⌘、⌃ 或 ⌥');
    await expect.element(shortcutKeys(NEXT_CARD).getByText(RECORDING)).toBeVisible();
    await userEvent.keyboard('{ArrowDown}');
    await expect
      .element(shortcutsLayer().getByRole('alert'))
      .toMatchTextContent('↓ 是列表和输入框自己要用的');
    await userEvent.keyboard('{Meta>}c{/Meta}');
    await expect
      .element(shortcutsLayer().getByRole('alert'))
      .toMatchTextContent('⌘C 是编辑文字用的');
    await userEvent.keyboard('{Escape}');
    await expect.element(shortcutsLayer().getByRole('alert')).not.toBeInTheDocument();
    expect(testPage.config.updates).toEqual([]);
  });

  test('改键时这一行不变宽、不变高，别的行不动（0304）：换键、加键、按着修饰键、不让用、撞了都一样；蓝框跟键帽一样高、不比它窄', async () => {
    await openSettings();
    await openShortcuts();
    const before = rowBoxes();
    expect(before).toHaveLength(10);
    const keyCap = shortcutKeys(NEXT_CARD).getByRole('button', { name: '改「下一张卡」的 ⌘]' });
    const capBox = keyCap.element().getBoundingClientRect();
    await editShortcut(NEXT_CARD, '⌘]');
    const recorderBox = recorderOf(NEXT_CARD).getBoundingClientRect();
    expect(recorderBox.height).toBeCloseTo(capBox.height, 0);
    expect(recorderBox.width).toBeGreaterThanOrEqual(capBox.width - 0.5);
    expect(rowBoxes()).toEqual(before);
    await userEvent.keyboard('{Meta>}');
    await expect.element(shortcutKeys(NEXT_CARD)).toMatchTextContent(/⌘$/);
    expect(recorderOf(NEXT_CARD).getBoundingClientRect().width).toBeCloseTo(recorderBox.width, 0);
    await userEvent.keyboard('{/Meta}j');
    await expect.element(shortcutsLayer().getByRole('alert')).toBeVisible();
    expect(rowBoxes()).toEqual(before);
    await userEvent.keyboard('{Meta>}d{/Meta}');
    await expect.element(shortcutsLayer().getByRole('button', { name: '拿过来' })).toBeVisible();
    expect(rowBoxes()).toEqual(before);
    await userEvent.keyboard('{Escape}');
    await editShortcut(NEXT_CARD);
    expect(rowBoxes()).toEqual(before);
  });

  test('点键帽录键：蓝框就在原来那个键帽的位置，横竖都不动，同一行别的键也不动（0305）', async () => {
    await openSettings();
    await openShortcuts();
    const keys = shortcutKeys(FULL_SCREEN);
    const caps = keys.getByRole('button', { name: /^改「全屏」的 / }).elements();
    const before = caps.map(boxOf);
    await editShortcut(FULL_SCREEN, '⌘↩');
    expect(boxOf(recorderOf(FULL_SCREEN))).toEqual(before[0]);
    const others = keys.getByRole('button', { name: /^改「全屏」的 / }).elements();
    expect(others.map(boxOf)).toEqual(before.slice(1));
    // 按住比原来多的修饰键（⌥⇧⌘ 比 ⌘↩ 多一格）：框不长，别的键不动（0305 一审 M1）
    await userEvent.keyboard('{Meta>}{Shift>}{Alt>}');
    await expect.element(shortcutKeys(FULL_SCREEN)).toMatchTextContent(/⌥⇧⌘/);
    expect(boxOf(recorderOf(FULL_SCREEN))).toEqual(before[0]);
    expect(others.map(boxOf)).toEqual(before.slice(1));
    await userEvent.keyboard('{/Alt}{/Shift}{/Meta}');
  });

  test('点「＋」加键：蓝框就在「＋」那一格，这一行原来的键都不动（0305）', async () => {
    await openSettings();
    await openShortcuts();
    const keys = shortcutKeys(NEXT_CARD);
    const capsBefore = keys
      .getByRole('button', { name: /^改「下一张卡」的 / })
      .elements()
      .map(boxOf);
    // 「＋」在最后那一格里居中，蓝框占的是整格
    const add = keys.getByRole('button', { name: '给「下一张卡」再加一个键' }).element();
    const addBox = (add.parentElement ?? add).getBoundingClientRect();
    await editShortcut(NEXT_CARD);
    const recorder = recorderOf(NEXT_CARD).getBoundingClientRect();
    expect(recorder.left).toBeCloseTo(addBox.left, 0);
    expect(recorder.right).toBeCloseTo(addBox.right, 0);
    const capsAfter = keys
      .getByRole('button', { name: /^改「下一张卡」的 / })
      .elements()
      .map(boxOf);
    expect(capsAfter).toEqual(capsBefore);
    // 按住 ⇧⌘：框不长，原来的键不动（0305 一审 M1）
    await userEvent.keyboard('{Meta>}{Shift>}');
    await expect.element(shortcutKeys(NEXT_CARD)).toMatchTextContent(/⇧⌘/);
    expect(recorderOf(NEXT_CARD).getBoundingClientRect().left).toBeCloseTo(addBox.left, 0);
    expect(
      keys
        .getByRole('button', { name: /^改「下一张卡」的 / })
        .elements()
        .map(boxOf),
    ).toEqual(capsBefore);
    await userEvent.keyboard('{/Shift}{/Meta}');
  });

  test('窄了键帽也不换到下一行（0304）：「全屏」两个键跟名字在同一行', async () => {
    await openSettings();
    await page.viewport(NARROW_WINDOW.width, NARROW_WINDOW.height);
    await openShortcuts();
    const keys = shortcutKeys('全屏').element().getBoundingClientRect();
    const title = shortcutsLayer()
      .getByText('全屏', { exact: true })
      .element()
      .getBoundingClientRect();
    expect(keys.top).toBeLessThan(title.bottom);
  });

  test('「全部恢复默认」把改过的几条一起恢复，「改过 n 条」跟着没了', async () => {
    await openSettings();
    await openShortcuts();
    await record(NEXT_CARD, '{Meta>}{Alt>}n{/Alt}{/Meta}', '⌘]');
    await record(CLOSE_TAB, '{Meta>}{Alt>}w{/Alt}{/Meta}', '⌘W');
    await expect.element(shortcutsLayer().getByText('改过 2 条')).toBeVisible();
    await userEvent.click(shortcutsLayer().getByRole('button', { name: '全部恢复默认' }));
    await expect.element(shortcutKeys(NEXT_CARD)).toHaveTextContent('⌘]');
    await expect.element(shortcutKeys(CLOSE_TAB)).toHaveTextContent('⌘W');
    await expect.element(shortcutsLayer().getByText(/^改过 \d+ 条$/)).not.toBeInTheDocument();
    expect(isRowChanged(NEXT_CARD)).toBe(false);
  });
});
