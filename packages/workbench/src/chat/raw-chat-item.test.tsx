import '@openatelier/ui/theme.css';
import {
  ChatRendererRegistryService,
  createClientRoot,
  PluginRoster,
} from '@openatelier/client-core';
import { agentIdSchema, hostIdSchema, type PermissionRequest } from '@openatelier/sdk';
import {
  ChatFallbackProvider,
  LocaleProvider,
  PendingRequestSlot,
  type PendingRequestActions,
} from '@openatelier/ui';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { RawChatItem } from './raw-chat-item.tsx';

const LOCALE = 'zh-CN';
const ACTIONS: PendingRequestActions = {
  approve: vi.fn<PendingRequestActions['approve']>(),
  deny: vi.fn<PendingRequestActions['deny']>(),
  answer: vi.fn<PendingRequestActions['answer']>(),
};
const REQUEST: PermissionRequest = {
  id: 'p1',
  provider: 'claude',
  name: 'Bash',
  kind: 'tool',
  title: '要运行命令',
  description: 'pnpm test',
  input: { command: 'pnpm test' },
};

describe('兜底渲染器', () => {
  test('没有渲染器认这一类时原样显示：种类、认得出的文字，原始数据能展开', async () => {
    const scope = new ChatRendererRegistryService(
      createClientRoot(),
      new PluginRoster(),
    ).createScope();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() =>
      root.render(
        <LocaleProvider locale={LOCALE}>
          <ChatFallbackProvider view={RawChatItem}>
            <PendingRequestSlot
              scope={scope}
              request={REQUEST}
              session={{
                hostId: hostIdSchema.parse('host-a'),
                agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
                cli: 'claude',
                model: null,
                cwd: '/repo',
                homePath: null,
                isDraft: false,
              }}
              actions={ACTIONS}
            />
          </ChatFallbackProvider>
        </LocaleProvider>,
      ),
    );
    onTestFinished(() => {
      act(() => root.unmount());
      container.remove();
    });

    await expect.element(page.getByText('原样显示：request.tool')).toBeVisible();
    await expect.element(page.getByText('要运行命令')).toBeVisible();
    await expect.element(page.getByText('pnpm test', { exact: true })).toBeVisible();
    await page.getByText('原始数据').click();
    await expect.element(page.getByText(/"command": "pnpm test"/u)).toBeVisible();
  });
});
