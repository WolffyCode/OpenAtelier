import './theme.css';
import { useState, type ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  SegmentedControl,
  SettingsDrillRow,
  SettingsNextProvider,
  SettingsNotice,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  settingsScrollerOf,
  Switch,
  useIsOpenNext,
} from './settings-parts.tsx';
import { ContentFitContext, type ContentFit } from './content-fit.ts';
import { renderForTest as render } from './render-testing.tsx';

const TITLE = '通用';
const SECTION = '关于';
const VERSION = '版本';
const VERSION_DETAIL = '装着的是哪一版';
// 提示条的描边是「令牌色 32% 混透明」，这里用同样的写法算出这个令牌在这一页上的样子
function ringOfToken(token: string): string {
  const element = document.body.appendChild(document.createElement('i'));
  element.style.boxShadow = `inset 0 0 0 1px color-mix(in srgb, var(${token}) 32%, transparent)`;
  const value = getComputedStyle(element).boxShadow;
  element.remove();
  return value;
}

const DANGER = '出错了';
const DANGER_TONE = 'danger';
const VERSION_VALUE = '开发版';
const TREE = 'agent对话树';
const KIND = 'openatelier.test/level';
const LIVE = '边写边匹配';
const JUMP = '跳过去';
const DRILL_ICON_NAME = 'info';
const ROW_ID = 'openatelier.test/about';
const PLAIN_BUTTON = 'button';
const LANGUAGE = '语言';
const TROUBLE = '⌘D 已经是「在右边插一张卡」';
const LANGUAGES = [
  { value: 'system', label: '跟随系统' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en', label: 'English' },
] as const;
const CARD_BODY = { position: 'relative', width: 400, height: 300, display: 'flex' } as const;
const ROW_COUNT = 40;
const SMALL_PANE = { height: 200, display: 'flex' } as const;
const SMALL_SCROLLING_LAYER = { height: 200, overflowY: 'auto' } as const;
const LAYER_ID = 'layer';
const CONTENT_FIT: ContentFit = 'content';
const rowNames = Array.from({ length: ROW_COUNT }, (_, index) => `第 ${index} 行`);

/** 很多行的一张卡；点按钮让最后一行露出来，每点一次算一次。 */
/** 一长串行，点「跳过去」交代露出最后一行；`fit` 是 `content` 时内容区不滚，外面这一层滚（页的第一层，需求 0270）。 */
function LongPane(props: { readonly fit?: ContentFit }): ReactNode {
  const [revealCount, setRevealCount] = useState(0);
  const fit = props.fit ?? 'frame';
  return (
    <div style={fit === CONTENT_FIT ? SMALL_SCROLLING_LAYER : SMALL_PANE} data-testid={LAYER_ID}>
      <button type={PLAIN_BUTTON} onClick={() => setRevealCount((count) => count + 1)}>
        {JUMP}
      </button>
      <ContentFitContext value={fit}>
        <SettingsPane>
          {rowNames.map((name, index) => (
            <SettingsRow
              key={name}
              title={name}
              revealCount={index === ROW_COUNT - 1 ? revealCount : 0}
            />
          ))}
        </SettingsPane>
      </ContentFitContext>
    </div>
  );
}

/** 一张卡里的一行下拉框；选了什么记在自己这里。 */
function LanguageRow(props: { readonly onChange: (value: string) => void }): ReactNode {
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]['value']>('system');
  return (
    <div style={CARD_BODY}>
      <SettingsPane>
        <SettingsRow title={LANGUAGE}>
          <SettingsSelect
            label={LANGUAGE}
            value={language}
            options={LANGUAGES}
            onChange={(value) => {
              setLanguage(value);
              props.onChange(value);
            }}
          />
        </SettingsRow>
      </SettingsPane>
    </div>
  );
}

const LANGUAGE_KEY = 'general.language';
const DEFAULT_TEXT = '跟随系统';
const COPY_NAME = `配置项 ${LANGUAGE_KEY}，点一下拷贝`;
// 右键一行的两个位置（相对那一行的左上角）
const RIGHT_CLICK_NEAR = { x: 20, y: 10 } as const;
const RIGHT_CLICK_FAR = { x: 70, y: 40 } as const;
// 菜单框比鼠标点的地方多出它自己的内边距
const MENU_SLACK = 6;

// 一个颜色令牌在这一页上算出来的颜色
function colorOfToken(token: string): string {
  const element = document.body.appendChild(document.createElement('i'));
  element.style.backgroundColor = `var(${token})`;
  const value = getComputedStyle(element).backgroundColor;
  element.remove();
  return value;
}
const STARTUPS = [
  { value: 'last-canvas', label: '上次的画布' },
  { value: 'first-canvas', label: '第一张画布' },
] as const;

/** 很多行；点按钮在最后一行下面展开一段，跟点开最后一条快捷键的改键一样。 */
function RowsWithDetail(): ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div style={SMALL_PANE}>
      <button type={PLAIN_BUTTON} onClick={() => setIsOpen(true)}>
        {JUMP}
      </button>
      <SettingsPane>
        {rowNames.map((name, index) => (
          <SettingsRow
            key={name}
            title={name}
            detail={isOpen && index === ROW_COUNT - 1 ? TROUBLE : undefined}
          />
        ))}
      </SettingsPane>
    </div>
  );
}

/** 「语言」那一行设置。 */
function languageRow(): Element | null {
  return page.getByText(LANGUAGE, { exact: true }).element().closest('[data-settings-row]');
}

/** 一节里一行语言：点按钮算改过；恢复默认、拷贝配置项名交给外面看。 */
function ChangedRow(props: {
  readonly onReset: () => void;
  readonly copyText?: (text: string) => void;
}): ReactNode {
  const [isChanged, setIsChanged] = useState(false);
  return (
    <div style={CARD_BODY}>
      <button type={PLAIN_BUTTON} onClick={() => setIsChanged(true)}>
        {JUMP}
      </button>
      <SettingsPane copyText={props.copyText}>
        <SettingsSection title={SECTION} onResetAll={isChanged ? props.onReset : undefined}>
          <SettingsRow
            title={LANGUAGE}
            description={VERSION_DETAIL}
            configKey={LANGUAGE_KEY}
            change={{ isChanged, defaultText: DEFAULT_TEXT, onReset: props.onReset }}
          >
            <span>{VERSION_VALUE}</span>
          </SettingsRow>
        </SettingsSection>
      </SettingsPane>
    </div>
  );
}

// 拿 useIsOpenNext 标当前项的一个按钮
function OpenedMark(props: { readonly name: string }): ReactNode {
  const isOpenNext = useIsOpenNext();
  return (
    <button type={PLAIN_BUTTON} aria-current={isOpenNext(KIND, { name: props.name })}>
      {props.name}
    </button>
  );
}

describe('画设置用的零件（需求 0048）', () => {
  test('小节标题是 h3，一行设置有名字、说明和右边的内容；页里不再有页标题', async () => {
    render(
      <SettingsPane>
        <SettingsSection title={TITLE}>
          <SettingsRow title={VERSION} description={VERSION_DETAIL}>
            <span>{VERSION_VALUE}</span>
          </SettingsRow>
        </SettingsSection>
      </SettingsPane>,
    );
    await expect.element(page.getByRole('heading', { level: 3, name: TITLE })).toBeVisible();
    await expect.element(page.getByRole('region', { name: TITLE })).toBeVisible();
    await expect.element(page.getByText(VERSION, { exact: true })).toBeVisible();
    await expect.element(page.getByText(VERSION_DETAIL)).toBeVisible();
    await expect.element(page.getByText(VERSION_VALUE)).toBeVisible();
    expect(page.getByRole('heading', { level: 2 }).elements()).toHaveLength(0);
  });

  test('小节不给标题：不画标题那一行，没有空的 header、h3（0292 一审 S2）', async () => {
    const container = render(
      <SettingsPane>
        <SettingsSection>
          <SettingsRow title={VERSION} />
        </SettingsSection>
      </SettingsPane>,
    );
    await expect.element(page.getByText(VERSION, { exact: true })).toBeVisible();
    expect(container.querySelectorAll('section header, section h3')).toHaveLength(0);
  });

  test('往下一层的一行带图标：图标在名字左边、同一行上；rowId 写在 data-row-id 上（需求 0297）', async () => {
    const container = render(
      <SettingsPane>
        <SettingsSection>
          <SettingsDrillRow
            title={VERSION}
            icon={DRILL_ICON_NAME}
            rowId={ROW_ID}
            onOpen={() => undefined}
          />
        </SettingsSection>
      </SettingsPane>,
    );
    const row = page.getByRole('button', { name: VERSION });
    await expect.element(row).toHaveAttribute('data-row-id', ROW_ID);
    const [icon] = container.querySelectorAll('button svg');
    const title = row.getByText(VERSION, { exact: true }).element().getBoundingClientRect();
    const iconBox = icon?.getBoundingClientRect();
    expect(iconBox?.right).toBeLessThan(title.left);
    expect(
      Math.abs((iconBox?.top ?? 0) + (iconBox?.height ?? 0) / 2 - (title.top + title.height / 2)),
    ).toBeLessThan(4);
  });

  test('开关是 switch，点一下交出相反的值；名字给读屏', async () => {
    const onChange = vi.fn<(isOn: boolean) => void>();
    render(<Switch label={LIVE} isOn={false} onChange={onChange} />);
    const toggle = page.getByRole('switch', { name: LIVE });
    await expect.element(toggle).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(toggle);
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  test('开关灰着时点不动，读屏读得出是不可用的', async () => {
    const onChange = vi.fn<(isOn: boolean) => void>();
    render(<Switch label={LIVE} isOn isDisabled onChange={onChange} />);
    const toggle = page.getByRole('switch', { name: LIVE });
    await expect.element(toggle).toBeDisabled();
    await expect.element(toggle).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(toggle, { force: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('提示条有两种语气：提醒是橙的，危险是红的，各用自己的令牌', async () => {
    render(
      <>
        <SettingsNotice text={TROUBLE} />
        <SettingsNotice text={DANGER} tone={DANGER_TONE} />
      </>,
    );
    const warning = page.getByText(TROUBLE).element().closest('[role="alert"]');
    const danger = page.getByText(DANGER).element().closest('[role="alert"]');
    if (warning === null || danger === null) {
      throw new Error('提示条没画出来');
    }
    expect(getComputedStyle(warning).boxShadow).toBe(ringOfToken('--oa-warning'));
    expect(getComputedStyle(danger).boxShadow).toBe(ringOfToken('--oa-danger'));
  });

  test('交代要露出哪一行：滚到那一行、亮一下；同一行再交代一次照样再来', async () => {
    const container = render(<LongPane />);
    const lastName = rowNames.at(-1) ?? '';
    const lastRow = page.getByText(lastName, { exact: true });
    const pane = container.querySelector('[data-settings-pane]');
    if (pane === null) {
      throw new Error('没有能滚的内容区');
    }
    expect(pane.scrollTop).toBe(0);
    await userEvent.click(page.getByRole('button', { name: JUMP }));
    await expect.poll(() => pane.scrollTop).toBeGreaterThan(0);
    const row = lastRow.element().closest('[data-settings-row]');
    expect(row?.getAnimations()).toHaveLength(1);
    const paneBox = pane.getBoundingClientRect();
    const rowBox = lastRow.element().getBoundingClientRect();
    expect(rowBox.bottom).toBeLessThanOrEqual(paneBox.bottom);

    pane.scrollTop = 0;
    await userEvent.click(page.getByRole('button', { name: JUMP }));
    await expect.poll(() => pane.scrollTop).toBeGreaterThan(0);
  });

  test('按内容长高（页的第一层，需求 0292）：内容区不滚，露出一行时滚的是外面整层', async () => {
    const container = render(<LongPane fit={CONTENT_FIT} />);
    const layer = container.querySelector(`[data-testid="${LAYER_ID}"]`);
    const lastRow = page.getByText(rowNames.at(-1) ?? '', { exact: true }).element();
    if (!(layer instanceof HTMLElement)) {
      throw new Error('没有外面那一层');
    }
    expect(settingsScrollerOf(lastRow)).toBe(layer);
    await userEvent.click(page.getByRole('button', { name: JUMP }));
    await expect.poll(() => layer.scrollTop).toBeGreaterThan(0);
    expect(lastRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      layer.getBoundingClientRect().bottom,
    );
  });

  test('一行下面展开一段：占满整行；落在可见区外面就只滚这一层的内容，让它整个露出来', async () => {
    const container = render(<RowsWithDetail />);
    const pane = container.querySelector('[data-settings-pane]');
    if (pane === null) {
      throw new Error('没有能滚的内容区');
    }
    expect(pane.scrollTop).toBe(0);
    await userEvent.click(page.getByRole('button', { name: JUMP }));
    const detail = page.getByText(TROUBLE);
    await expect.element(detail).toBeVisible();
    await expect.poll(() => pane.scrollTop).toBeGreaterThan(0);
    const paneBox = pane.getBoundingClientRect();
    const detailBox = detail.element().getBoundingClientRect();
    expect(detailBox.bottom).toBeLessThanOrEqual(paneBox.bottom);
    expect(detailBox.top).toBeGreaterThanOrEqual(paneBox.top);
    const rowBox = detail.element().closest('[data-settings-row]')?.getBoundingClientRect();
    expect(detailBox.width).toBeGreaterThan((rowBox?.width ?? 0) / 2);
  });

  test('一行设置（需求 0287）：行高至少 54；窄到放不下时控件挪到下一行，名字不压扁', async () => {
    const rowOf = (width: number) => (
      <div style={{ width }}>
        <SettingsRow title={LANGUAGE} description={VERSION_DETAIL}>
          <SegmentedControl
            label={LANGUAGE}
            value={STARTUPS[0].value}
            options={STARTUPS}
            onChange={() => undefined}
          />
        </SettingsRow>
      </div>
    );
    render(rowOf(600));
    render(rowOf(260));
    const [wide, narrow] = page.getByText(LANGUAGE, { exact: true }).elements();
    const [wideControl, narrowControl] = page
      .getByRole('radiogroup', { name: LANGUAGE })
      .elements();
    const wideRow = wide?.closest('[data-settings-row]')?.getBoundingClientRect();
    expect(wideRow?.height).toBeGreaterThanOrEqual(54);
    expect(wideControl?.getBoundingClientRect().top).toBeLessThan(
      wide?.getBoundingClientRect().bottom ?? 0,
    );
    expect(narrowControl?.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      narrow?.getBoundingClientRect().bottom ?? 0,
    );
  });

  test('改过（需求 0287）：左边一道蓝线、「恢复默认」提示写默认值、小节出「全部恢复默认」；没改过都没有', async () => {
    const onReset = vi.fn<() => void>();
    render(<ChangedRow onReset={onReset} />);
    expect(languageRow()?.getAttribute('data-changed')).toBe('false');
    await expect.element(page.getByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: '全部恢复默认' }))
      .not.toBeInTheDocument();

    await userEvent.click(page.getByRole('button', { name: JUMP }));
    expect(languageRow()?.getAttribute('data-changed')).toBe('true');
    const line = getComputedStyle(languageRow() ?? document.body, '::after');
    expect(line.width).toBe('2px');
    expect(line.backgroundColor).toBe(colorOfToken('--oa-info'));
    const reset = page.getByRole('button', { name: '恢复默认', exact: true });
    await expect.element(reset).toHaveAttribute('title', `恢复默认：${DEFAULT_TEXT}`);
    await userEvent.click(reset);
    await userEvent.click(page.getByRole('button', { name: '全部恢复默认' }));
    expect(onReset).toHaveBeenCalledTimes(2);
  });

  test('配置项名（需求 0287）：页面没给剪贴板就没有，平时也不写出来', async () => {
    render(<ChangedRow onReset={() => undefined} />);
    await expect.element(page.getByText(LANGUAGE_KEY)).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: COPY_NAME })).not.toBeInTheDocument();
  });

  test('配置项名（需求 0287）：悬停一行出「{ }」，点了拷贝', async () => {
    const copyText = vi.fn<(text: string) => void>();
    render(<ChangedRow onReset={() => undefined} copyText={copyText} />);
    const copy = page.getByRole('button', { name: COPY_NAME });
    expect(getComputedStyle(copy.element()).opacity).toBe('0');
    await userEvent.hover(page.getByText(LANGUAGE, { exact: true }));
    await expect.poll(() => getComputedStyle(copy.element()).opacity).toBe('1');
    await userEvent.click(copy);
    expect(copyText.mock.calls).toEqual([[LANGUAGE_KEY]]);
  });

  test('右键一行（需求 0287）：菜单里「恢复默认」（没改过灰着）、「拷贝配置项名」，选了照做', async () => {
    const copyText = vi.fn<(text: string) => void>();
    const onReset = vi.fn<() => void>();
    render(<ChangedRow onReset={onReset} copyText={copyText} />);
    const title = page.getByText(LANGUAGE, { exact: true });
    const menu = page.getByRole('menu', { name: LANGUAGE });
    await userEvent.click(title, { button: 'right' });
    await expect.element(menu.getByRole('menuitem', { name: '恢复默认' })).toBeDisabled();
    await userEvent.click(menu.getByRole('menuitem', { name: '拷贝配置项名' }));
    expect(copyText.mock.calls).toEqual([[LANGUAGE_KEY]]);
    await expect.element(menu).not.toBeInTheDocument();

    await userEvent.click(page.getByRole('button', { name: JUMP }));
    await userEvent.click(title, { button: 'right' });
    await userEvent.click(menu.getByRole('menuitem', { name: '恢复默认' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  test('右键一行（0287 一审 S4）：菜单开在鼠标那里；同一行再右键，在新位置重开、不是关掉', async () => {
    render(<ChangedRow onReset={() => undefined} copyText={() => undefined} />);
    const row = languageRow();
    if (!(row instanceof HTMLElement)) {
      throw new Error('没有「语言」那一行');
    }
    const menu = page.getByRole('menu', { name: LANGUAGE });
    const box = row.getBoundingClientRect();
    // 直接派发右键事件：真的点第二下会先落在开着的菜单外面那一下关掉菜单，这里只看行收到右键以后怎么开
    for (const offset of [RIGHT_CLICK_NEAR, RIGHT_CLICK_FAR]) {
      const clientX = box.left + offset.x;
      const clientY = box.top + offset.y;
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX, clientY }));
      await expect.element(menu).toBeVisible();
      const menuBox = menu.element().getBoundingClientRect();
      expect(Math.abs(menuBox.left - (box.left + offset.x))).toBeLessThanOrEqual(MENU_SLACK);
      expect(Math.abs(menuBox.top - (box.top + offset.y))).toBeLessThanOrEqual(MENU_SLACK);
    }
  });

  test('往下一层的一行（需求 0287）：整行是按钮，右边写现在的值；点、↩、空格都往下开', async () => {
    const onOpen = vi.fn<() => void>();
    render(
      <SettingsPane>
        <SettingsDrillRow
          title={TREE}
          description={VERSION_DETAIL}
          value={VERSION_VALUE}
          isChanged
          onOpen={onOpen}
        />
      </SettingsPane>,
    );
    const row = page.getByRole('button', { name: new RegExp(`^${TREE}`) });
    await expect.element(row.getByText(VERSION_VALUE)).toBeVisible();
    await expect.element(row).toHaveAttribute('data-changed', 'true');
    await userEvent.click(row);
    row.element().focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  test('分段按钮（需求 0287）：选着的那段 aria-checked，点别的交出去，点选着的不交', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(
      <SegmentedControl
        label={LANGUAGE}
        value={STARTUPS[0].value}
        options={STARTUPS}
        onChange={onChange}
      />,
    );
    const group = page.getByRole('radiogroup', { name: LANGUAGE });
    await expect
      .element(group.getByRole('radio', { name: STARTUPS[0].label }))
      .toHaveAttribute('aria-checked', 'true');
    await userEvent.click(group.getByRole('radio', { name: STARTUPS[0].label }));
    await userEvent.click(group.getByRole('radio', { name: STARTUPS[1].label }));
    expect(onChange.mock.calls).toEqual([[STARTUPS[1].value]]);
  });

  test('下拉框：显示现在的，点开打着勾，选了交出去；选现在这个、点外面、再点一下按钮都只是关掉', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<LanguageRow onChange={onChange} />);
    const select = page.getByRole('button', { name: new RegExp(`^${LANGUAGE}`) });
    const menu = page.getByRole('menu', { name: LANGUAGE });
    await expect.element(select).toHaveTextContent('跟随系统');
    await userEvent.click(select);
    await expect.element(select).toHaveAttribute('aria-expanded', 'true');
    await expect
      .element(menu.getByRole('menuitemcheckbox', { name: '跟随系统' }))
      .toHaveAttribute('aria-checked', 'true');
    // 菜单在按钮下面，整个在窗口里；可以伸出这张卡（需求 0084）
    const menuBox = menu.element().getBoundingClientRect();
    expect(menuBox.top).toBeGreaterThanOrEqual(select.element().getBoundingClientRect().bottom);
    expect(menuBox.right).toBeLessThanOrEqual(window.innerWidth);

    await userEvent.click(menu.getByText('English'));
    expect(onChange.mock.calls).toEqual([['en']]);
    await expect.element(select).toHaveTextContent('English');
    await expect.element(select).toHaveFocus();

    await userEvent.click(select);
    await userEvent.click(select);
    await expect.element(menu).not.toBeInTheDocument();
    await userEvent.click(select);
    await userEvent.keyboard('{Escape}');
    await expect.element(menu).not.toBeInTheDocument();
    await userEvent.click(select);
    await userEvent.click(menu.getByText('English'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test('提示条是 alert，下面放得了按钮', async () => {
    render(
      <SettingsNotice text={TROUBLE}>
        <button type={PLAIN_BUTTON}>{JUMP}</button>
      </SettingsNotice>,
    );
    await expect.element(page.getByRole('alert').getByText(TROUBLE)).toBeVisible();
    await expect.element(page.getByRole('alert').getByRole('button')).toBeVisible();
  });

  test('useIsOpenNext 问外壳右边开着的是不是它；不在设置里时一律不是', async () => {
    const isOpenNext = (kind: string, target: unknown): boolean =>
      kind === KIND && JSON.stringify(target) === JSON.stringify({ name: TREE });
    render(
      <SettingsNextProvider isOpenNext={isOpenNext}>
        <OpenedMark name={TREE} />
        <OpenedMark name={VERSION} />
      </SettingsNextProvider>,
    );
    await expect
      .element(page.getByRole('button', { name: TREE }))
      .toHaveAttribute('aria-current', 'true');
    await expect
      .element(page.getByRole('button', { name: VERSION }))
      .toHaveAttribute('aria-current', 'false');
  });

  test('画布上的组件也能用 useIsOpenNext，一律不是', async () => {
    render(<OpenedMark name={TREE} />);
    await expect
      .element(page.getByRole('button', { name: TREE }))
      .toHaveAttribute('aria-current', 'false');
  });
});
