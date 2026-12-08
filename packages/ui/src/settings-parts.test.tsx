import './theme.css';
import { useState, type ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  ChangedDot,
  SettingsLinkRow,
  SettingsListItem,
  SettingsNextProvider,
  SettingsNotice,
  SettingsPane,
  SettingsPanel,
  SettingsPanels,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsTable,
  SettingsTableDetail,
  SettingsTableRow,
  SettingsTitle,
  Switch,
  useIsOpenNext,
} from './settings-parts.tsx';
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
const LIVE = '边写边匹配';
const JUMP = '跳过去';
const PLAIN_BUTTON = 'button';
const KIND = 'openatelier.test/level';
const LANGUAGE = '语言';
const CHANGED = '改过';
const TROUBLE = '⌘D 已经是「在右边插一张卡」';
const LANGUAGES = [
  { value: 'system', label: '跟随系统' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en', label: 'English' },
] as const;
const CARD_BODY = { position: 'relative', width: 400, height: 300, display: 'flex' } as const;
const ROW_COUNT = 40;
const SMALL_PANE = { height: 200, display: 'flex' } as const;
const rowNames = Array.from({ length: ROW_COUNT }, (_, index) => `第 ${index} 行`);

/** 很多行的一张卡；点按钮让最后一行露出来，每点一次算一次。 */
function LongPane(): ReactNode {
  const [revealCount, setRevealCount] = useState(0);
  return (
    <div style={SMALL_PANE}>
      <button type={PLAIN_BUTTON} onClick={() => setRevealCount((count) => count + 1)}>
        {JUMP}
      </button>
      <SettingsPane>
        {rowNames.map((name, index) => (
          <SettingsRow
            key={name}
            title={name}
            revealCount={index === ROW_COUNT - 1 ? revealCount : 0}
          />
        ))}
      </SettingsPane>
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

/** 很多行能点开的；点按钮把最后一行变成当前的，跟从搜索跳过来一样。 */
function LongLinkPane(): ReactNode {
  const [currentName, setCurrentName] = useState<string | undefined>(undefined);
  return (
    <div style={SMALL_PANE}>
      <button type={PLAIN_BUTTON} onClick={() => setCurrentName(rowNames.at(-1))}>
        {JUMP}
      </button>
      <SettingsPane>
        {rowNames.map((name) => (
          <SettingsLinkRow
            key={name}
            title={name}
            isCurrent={name === currentName}
            onSelect={() => undefined}
          />
        ))}
      </SettingsPane>
    </div>
  );
}

const TABLE_COLUMNS = ['操作', '按键', '来源'];
const KEY_LABEL = '⌘F';
const LANGUAGE_KEY = 'general.language';

/** 名字是 `name` 的几块面板各在哪，按出现的先后。 */
function boxesOf(name: string): DOMRect[] {
  return page
    .getByRole('region', { name })
    .elements()
    .map((element) => element.getBoundingClientRect());
}

/** 很多行的一张表；点按钮让最后一行露出来，第二行下面展开一段。 */
function LongTable(): ReactNode {
  const [revealCount, setRevealCount] = useState(0);
  return (
    <div style={SMALL_PANE}>
      <button type={PLAIN_BUTTON} onClick={() => setRevealCount((count) => count + 1)}>
        {JUMP}
      </button>
      <SettingsPane>
        <SettingsTable label={TREE} columns={TABLE_COLUMNS}>
          {rowNames.map((name, index) => (
            <SettingsTableRow key={name} revealCount={index === ROW_COUNT - 1 ? revealCount : 0}>
              <td>{name}</td>
              <td>{KEY_LABEL}</td>
              <td>{CHANGED}</td>
            </SettingsTableRow>
          ))}
          <SettingsTableDetail>{TROUBLE}</SettingsTableDetail>
        </SettingsTable>
      </SettingsPane>
    </div>
  );
}

/** 很多行的一张表；点按钮在最后一行下面展开一段，跟点开最后一行的改键一样。 */
function TableWithDetail(): ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div style={SMALL_PANE}>
      <button type={PLAIN_BUTTON} onClick={() => setIsOpen(true)}>
        {JUMP}
      </button>
      <SettingsPane>
        <SettingsTable label={TREE} columns={TABLE_COLUMNS}>
          {rowNames.map((name) => (
            <SettingsTableRow key={name}>
              <td>{name}</td>
              <td>{KEY_LABEL}</td>
              <td>{CHANGED}</td>
            </SettingsTableRow>
          ))}
          {isOpen ? <SettingsTableDetail>{TROUBLE}</SettingsTableDetail> : null}
        </SettingsTable>
      </SettingsPane>
    </div>
  );
}

function OpenedMark(props: { readonly name: string }): ReactNode {
  const isOpenNext = useIsOpenNext();
  return (
    <SettingsListItem
      title={props.name}
      isCurrent={isOpenNext(KIND, { name: props.name })}
      onSelect={() => undefined}
    />
  );
}

describe('画设置用的零件（需求 0048）', () => {
  test('标题和小节标题是标题元素，一行设置有名字、说明和右边的内容', async () => {
    render(
      <SettingsPane>
        <SettingsTitle title={TITLE} />
        <SettingsSection title={SECTION}>
          <SettingsRow title={VERSION} description={VERSION_DETAIL}>
            <span>{VERSION_VALUE}</span>
          </SettingsRow>
        </SettingsSection>
      </SettingsPane>,
    );
    await expect.element(page.getByRole('heading', { level: 2, name: TITLE })).toBeVisible();
    await expect.element(page.getByRole('heading', { level: 3, name: SECTION })).toBeVisible();
    await expect.element(page.getByText(VERSION, { exact: true })).toBeVisible();
    await expect.element(page.getByText(VERSION_DETAIL)).toBeVisible();
    await expect.element(page.getByText(VERSION_VALUE)).toBeVisible();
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

  test('列表项、能点开的一行：当前项标出来，点了调 onSelect', async () => {
    const onSelect = vi.fn<(name: string) => void>();
    render(
      <>
        <SettingsListItem title={TREE} isCurrent onSelect={() => onSelect('列表项')} />
        <SettingsLinkRow
          title={VERSION}
          description={VERSION_DETAIL}
          isCurrent={false}
          onSelect={() => onSelect('一行')}
        />
      </>,
    );
    await expect
      .element(page.getByRole('button', { name: TREE }))
      .toHaveAttribute('aria-current', 'true');
    const row = page.getByRole('button', { name: new RegExp(`^${VERSION}`) });
    await expect.element(row).toHaveAttribute('aria-current', 'false');
    await userEvent.click(page.getByRole('button', { name: TREE }));
    await userEvent.click(row);
    expect(onSelect.mock.calls.flat()).toEqual(['列表项', '一行']);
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

  test('表（需求 0081）：列名是列头，展开的一段占满整行；交代要露出哪一行照样滚到、亮一下', async () => {
    const container = render(<LongTable />);
    await expect
      .element(page.getByRole('table', { name: TREE }).getByRole('columnheader'))
      .toHaveLength(TABLE_COLUMNS.length);
    const detail = page.getByText(TROUBLE).element().closest('td');
    expect(detail?.colSpan).toBe(TABLE_COLUMNS.length);
    const pane = container.querySelector('[data-settings-pane]');
    await userEvent.click(page.getByRole('button', { name: JUMP }));
    await expect.poll(() => pane?.scrollTop ?? 0).toBeGreaterThan(0);
    const row = page
      .getByText(rowNames.at(-1) ?? '', { exact: true })
      .element()
      .closest('tr');
    expect(row?.getAnimations()).toHaveLength(1);
  });

  test('表里在靠下的一行下面展开一段：只滚这张卡的内容，让展开的那段整个露出来', async () => {
    const container = render(<TableWithDetail />);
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
  });

  test('面板（需求 0081）：够宽时并排，窄了上下排；一行设置能写出它在配置文件里的名字', async () => {
    const panels = (width: number) => (
      <div style={{ width }}>
        <SettingsPanels>
          <SettingsPanel title={SECTION} aside={VERSION_VALUE}>
            <SettingsRow title={LANGUAGE} description={VERSION_DETAIL} configKey={LANGUAGE_KEY} />
          </SettingsPanel>
          <SettingsPanel title={TITLE}>
            <SettingsRow title={VERSION} />
          </SettingsPanel>
        </SettingsPanels>
      </div>
    );
    render(panels(1200));
    render(panels(500));
    const [wideFirst, narrowFirst] = boxesOf(SECTION);
    const [wideSecond, narrowSecond] = boxesOf(TITLE);
    expect(wideSecond?.top).toBe(wideFirst?.top);
    expect(wideSecond?.left).toBeGreaterThan(wideFirst?.right ?? 0);
    expect(narrowSecond?.top).toBeGreaterThan((narrowFirst?.bottom ?? 0) - 1);
    await expect.element(page.getByText(LANGUAGE_KEY).first()).toBeVisible();
    await expect.element(page.getByText(VERSION_VALUE).first()).toBeVisible();
  });

  test('能点开的一行成了当前的、又不在眼前：滚到它', async () => {
    render(<LongLinkPane />);
    const lastRow = page.getByRole('button', { name: rowNames.at(-1) ?? '', exact: true });
    await expect.element(lastRow).not.toBeInViewport();
    await userEvent.click(page.getByRole('button', { name: JUMP }));
    await expect.element(lastRow).toBeInViewport();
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

  test('提示条是 alert，下面放得了按钮；蓝点有名字', async () => {
    render(
      <>
        <SettingsNotice text={TROUBLE}>
          <button type={PLAIN_BUTTON}>{JUMP}</button>
        </SettingsNotice>
        <SettingsListItem title={TREE} isCurrent={false} onSelect={() => undefined}>
          <ChangedDot label={CHANGED} />
        </SettingsListItem>
      </>,
    );
    await expect.element(page.getByRole('alert').getByText(TROUBLE)).toBeVisible();
    await expect.element(page.getByRole('alert').getByRole('button')).toBeVisible();
    const item = page.getByRole('button', { name: new RegExp(`^${TREE}`) });
    await expect.element(item.getByRole('img', { name: CHANGED })).toBeVisible();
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
