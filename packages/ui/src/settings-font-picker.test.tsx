import './theme.css';
import { DEFAULT_UI_FONT_STACK } from '@openatelier/sdk';
import { act, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { PopupMenu } from './popup-menu.tsx';
import { SettingsFontPicker, type SettingsFontPickerProps } from './settings-font-picker.tsx';

const LABEL = '界面字体';
const PLACEHOLDER = '系统默认';
const TEXTS = {
  custom: '自定义',
  customTyped: '回车用这一串',
  customSaved: '自己输入的',
  expand: '展开「界面字体」的候选',
};
const CHOICES = [
  { value: 'PingFang SC', label: 'PingFang SC 苹方', hint: 'Mac 自带' },
  { value: 'Helvetica Neue', label: 'Helvetica Neue', hint: 'Mac 自带' },
  { value: 'Segoe UI', label: 'Segoe UI', hint: 'Windows 自带' },
];
const TYPED = " 'JetBrains Mono', Menlo;";
const CLEANED = "'JetBrains Mono', Menlo";
const AT_BOTTOM: CSSProperties = { position: 'fixed', bottom: 8, right: 8 };
const SCROLLER: CSSProperties = { height: 120, overflowY: 'auto' };
const TALL: CSSProperties = { height: 600 };
const MENU_ANCHOR = { x: 400, y: 200 };
const MENU_LABEL = '菜单';
const MENU_ENTRIES = [{ kind: 'item', id: 'a', label: '一项' }] as const;
const PLAIN_BUTTON = 'button';
const BEFORE = '前面';
const HELVETICA = 'Helvetica Neue';
const SEGOE = 'Segoe UI';
const SCROLLER_ID = 'scroller';
const GENERIC_SANS = 'sans-serif';

function looksOf(element: Element): readonly string[] {
  const style = getComputedStyle(element);
  return [style.backgroundColor, style.borderColor, style.boxShadow, style.borderRadius];
}

function noChange(): (value: string) => void {
  return vi.fn<(value: string) => void>();
}

/** 把一段界面渲染出来；测试结束时自己卸掉。 */
function render(element: ReactNode): void {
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
}

/** 一个字体下拉框，跟真的设置一样：选了就存，存了框里换成新的值。 */
function Picker(props: {
  readonly initial?: string;
  readonly onChange: (value: string) => void;
  readonly style?: CSSProperties;
}): ReactNode {
  const [value, setValue] = useState(props.initial ?? '');
  const pickerProps: SettingsFontPickerProps = {
    label: LABEL,
    value,
    placeholder: PLACEHOLDER,
    defaultChoice: { label: PLACEHOLDER, hint: '苹方、微软雅黑' },
    choices: CHOICES,
    defaultStack: DEFAULT_UI_FONT_STACK,
    genericFamily: GENERIC_SANS,
    texts: TEXTS,
    onChange: (next) => {
      props.onChange(next);
      setValue(next);
    },
  };
  return (
    <div style={props.style}>
      <button type={PLAIN_BUTTON}>{BEFORE}</button>
      <SettingsFontPicker {...pickerProps} />
    </div>
  );
}

const input = page.getByRole('combobox', { name: LABEL });
const list = page.getByRole('listbox', { name: LABEL });

function optionNamed(name: string) {
  return list.getByRole('option', { name: new RegExp(`^.?${name}`) });
}

async function focusInput(): Promise<void> {
  await userEvent.click(page.getByRole('button', { name: BEFORE }));
  await userEvent.keyboard('{Tab}');
  await expect.element(input).toHaveFocus();
}

describe('字体下拉框（需求 0104）', () => {
  test('点框展开：系统默认在第一项，候选各用自己的字体画、右边写在哪儿有，当前的打勾', async () => {
    render(<Picker initial={HELVETICA} onChange={noChange()} />);
    await userEvent.click(input);
    await expect.element(list).toBeVisible();
    await expect.element(input).toHaveAttribute('aria-expanded', 'true');
    const options = list.getByRole('option').elements();
    expect(options.map((option) => option.textContent)).toEqual([
      `${PLACEHOLDER}苹方、微软雅黑`,
      'PingFang SC 苹方Mac 自带',
      '✓Helvetica NeueMac 自带',
      'Segoe UIWindows 自带',
    ]);
    await expect.element(optionNamed('Helvetica Neue')).toHaveAttribute('aria-selected', 'true');
    const label = page.getByText('PingFang SC 苹方').element();
    expect(getComputedStyle(label).fontFamily).toBe('"PingFang SC", sans-serif');
    expect(getComputedStyle(input.element()).fontFamily).toMatch(/^"Helvetica Neue", system-ui/);
  });

  test('键盘：↓ 展开，↑↓ 移动、首尾相接，回车选高亮的那一项', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Picker onChange={onChange} />);
    await focusInput();
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(list).toBeVisible();
    const hotId = (): string | null => input.element().getAttribute('aria-activedescendant');
    expect(document.getElementById(hotId() ?? '')?.textContent).toMatch(/^✓系统默认/);
    await userEvent.keyboard('{ArrowUp}');
    expect(document.getElementById(hotId() ?? '')?.textContent).toMatch(/^Segoe UI/);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect.element(optionNamed('PingFang SC')).toHaveAttribute('data-hot', 'true');
    await userEvent.keyboard('{Enter}');
    expect(onChange.mock.calls).toEqual([['PingFang SC']]);
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(input).toHaveValue('PingFang SC');
    await expect.element(input).toHaveFocus();
  });

  test('鼠标：停在哪一项就高亮哪一项，点了选它；选现在这个不交出去', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Picker initial={SEGOE} onChange={onChange} />);
    await userEvent.click(page.getByRole('button', { name: TEXTS.expand }));
    await expect.element(input).toHaveFocus();
    await userEvent.hover(optionNamed('Helvetica Neue'));
    await expect.element(optionNamed('Helvetica Neue')).toHaveAttribute('data-hot', 'true');
    await userEvent.click(optionNamed('Segoe UI'));
    await expect.element(list).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(input);
    await userEvent.click(optionNamed(PLACEHOLDER));
    expect(onChange.mock.calls).toEqual([['']]);
  });

  test('手敲一串：框里和「自定义」那行用这串画，回车存清洗过的；再打开它在「自定义」里打着勾', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Picker onChange={onChange} />);
    await focusInput();
    await userEvent.keyboard(TYPED);
    const custom = list.getByRole('group', { name: TEXTS.custom }).getByRole('option');
    await expect.element(custom).toHaveTextContent(`${CLEANED}${TEXTS.customTyped}`);
    await expect.element(custom).toHaveAttribute('data-hot', 'true');
    expect(getComputedStyle(input.element()).fontFamily).toMatch(/^"JetBrains Mono", Menlo, /);
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onChange.mock.calls).toEqual([[CLEANED]]);
    await expect.element(input).toHaveValue(CLEANED);
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(custom).toHaveTextContent(`✓${CLEANED}${TEXTS.customSaved}`);
  });

  test('敲到跟某个候选一样：高亮那个候选，不出「自定义」', async () => {
    render(<Picker onChange={noChange()} />);
    await focusInput();
    await userEvent.keyboard('Segoe UI');
    await expect.element(optionNamed('Segoe UI')).toHaveAttribute('data-hot', 'true');
    await expect.element(list.getByRole('group')).not.toBeInTheDocument();
  });

  test('Esc 先收起下拉，再按一次撤回敲的；都不存', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Picker initial={SEGOE} onChange={onChange} />);
    await focusInput();
    await userEvent.keyboard('{Control>}a{/Control}{Meta>}a{/Meta}Inter');
    await expect.element(list).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(input).toHaveValue('Inter');
    await userEvent.keyboard('{Escape}');
    await expect.element(input).toHaveValue('Segoe UI');
    await userEvent.keyboard('{Tab}');
    expect(onChange).not.toHaveBeenCalled();
  });

  test('Tab 离开：收起下拉，敲的那串存下来', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(<Picker onChange={onChange} />);
    await focusInput();
    await userEvent.keyboard('Inter');
    await userEvent.keyboard('{Tab}');
    await expect.element(list).not.toBeInTheDocument();
    expect(onChange.mock.calls).toEqual([['Inter']]);
  });

  test('框外面那一层滚了：收起来，敲的还在框里', async () => {
    render(
      <div style={SCROLLER} data-testid={SCROLLER_ID}>
        <Picker onChange={noChange()} />
        <div style={TALL} />
      </div>,
    );
    await focusInput();
    await userEvent.keyboard('Inter');
    await expect.element(list).toBeVisible();
    page.getByTestId(SCROLLER_ID).element().scrollTop = 40;
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(input).toHaveValue('Inter');
  });

  test('框在窗口底下：往上开，整个在窗口里', async () => {
    render(<Picker onChange={noChange()} style={AT_BOTTOM} />);
    await userEvent.click(input);
    await expect.element(list).toBeVisible();
    await expect
      .poll(() => list.element().getBoundingClientRect().bottom)
      .toBeLessThanOrEqual(input.element().getBoundingClientRect().top);
    expect(list.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  });

  test('弹层和高亮跟 PopupMenu 是同一份样式', async () => {
    render(
      <>
        <Picker onChange={noChange()} />
        <PopupMenu
          label={MENU_LABEL}
          entries={MENU_ENTRIES}
          anchor={MENU_ANCHOR}
          onChoose={vi.fn<(id: string) => void>()}
          onClose={vi.fn<() => void>()}
        />
      </>,
    );
    const menu = page.getByRole('menu', { name: MENU_LABEL });
    const menuItem = menu.getByRole('menuitem');
    await expect.element(menuItem).toHaveAttribute('data-hot', 'true');
    await focusInput();
    await userEvent.keyboard('{ArrowDown}');
    const hot = optionNamed(PLACEHOLDER);
    await expect.element(hot).toHaveAttribute('data-hot', 'true');
    expect(looksOf(list.element())).toEqual(looksOf(menu.element()));
    expect(getComputedStyle(hot.element()).backgroundColor).toBe(
      getComputedStyle(menuItem.element()).backgroundColor,
    );
  });
});
