import './theme.css';
import { act, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  SettingsLinkRow,
  SettingsListItem,
  SettingsNextProvider,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  SettingsTitle,
  Switch,
  useIsOpenNext,
} from './settings-parts.tsx';

const TITLE = '通用';
const SECTION = '关于';
const VERSION = '版本';
const VERSION_DETAIL = '装着的是哪一版';
const VERSION_VALUE = '开发版';
const TREE = '对话树';
const LIVE = '边写边匹配';
const JUMP = '跳过去';
const PLAIN_BUTTON = 'button';
const KIND = 'openatelier.test/level';
const ROW_COUNT = 40;
const SMALL_PANE = { height: 200, display: 'flex' } as const;
const rowNames = Array.from({ length: ROW_COUNT }, (_, index) => `第 ${index} 行`);

/** 把一段界面渲染出来；测试结束时自己卸掉。 */
function render(element: ReactNode): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  onTestFinished(() => {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    act(() => root.unmount());
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
    container.remove();
  });
  return container;
}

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
