// 选择器界面的组件测试共用：起选择器模型（接假文件服务）、把界面画出来
import '@openatelier/ui/theme.css';
import type { PickOptions } from '@openatelier/sdk';
import { manyFiles, type FakeEntrySpec } from '@openatelier/testkit';
import { themeTokens, LocaleProvider, StandaloneShortcutScope } from '@openatelier/ui';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { DEV, HOME, openPicker, settled, type PickerSetup } from '../models/picker-testing.ts';
import { pickerShortcuts } from '../picker-shortcuts.ts';
import { PickerView } from './picker-view.tsx';

const LOCALE = 'zh-CN';
// 弹层交给视图的框：页面的 70%，跟选择器默认一样大（需求 0220）
const BOX = { width: 840, height: 560, cols: 0, rows: 0 };
const PLATFORM = { has: () => false };
const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;
const POPUP_LAYER = 'popup';
export const LIWA = `${DEV}/liwa`;
export const HUGE = '/huge';
const HUGE_FILE_COUNT = 20_000;
// 页面比选择器大一圈，选择器整个看得见
const PAGE_SIZE = { width: 1200, height: 800 };
const ENTRIES: Readonly<Record<string, FakeEntrySpec>> = {
  [`${HOME}/Desktop/vscode`]: 'dir',
  [`${LIWA}/src/main.ts`]: 'file',
  [`${LIWA}/README.md`]: 'file',
  [`${DEV}/codex`]: 'dir',
  [`${DEV}/GlassBar`]: 'dir',
  [`${DEV}/notes.md`]: { kind: 'file', size: 2048 },
  [`${DEV}/logo.png`]: 'file',
  [`${DEV}/.env`]: 'file',
  [`${DEV}/Locked`]: { kind: 'dir', isReadable: false },
  [`${HOME}/Empty`]: 'dir',
  [`${HOME}/OnlyHidden/.secret`]: 'file',
  ...manyFiles(HUGE, HUGE_FILE_COUNT),
};

export function option(name: string) {
  return page.getByRole('option', { name, exact: true });
}

/** 起选择器模型、把界面画出来（页面 1200 × 800，选择器默认占它的 70%：840 × 560）。 */
export async function showPicker(options: Partial<PickOptions> = {}, setup: PickerSetup = {}) {
  await page.viewport(PAGE_SIZE.width, PAGE_SIZE.height);
  const opened = await openPicker(
    {
      title: '添加项目',
      subtitle: '选一个目录，加进 agent对话树 1',
      confirmLabel: '添加项目',
      ...options,
    },
    { entries: ENTRIES, ...setup },
  );
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() =>
    root.render(
      <LocaleProvider locale={LOCALE}>
        <StandaloneShortcutScope
          keyboard={MAC_KEYBOARD}
          owner={opened.model.type}
          layer={POPUP_LAYER}
          shortcuts={pickerShortcuts}
          model={opened.model}
          onError={() => undefined}
        >
          <PickerView
            model={opened.model}
            size={BOX}
            isFocused
            isActive
            isReadOnly={false}
            theme={themeTokens}
            platform={PLATFORM}
          />
        </StandaloneShortcutScope>
      </LocaleProvider>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  return opened;
}

/** 起选择器、等它把 `path` 这个目录读完。 */
export async function showAt(
  path: string,
  options: Partial<PickOptions> = {},
  setup: PickerSetup = {},
) {
  const opened = await showPicker({ startPath: path, ...options }, setup);
  await settled(opened.model, path);
  return opened;
}
