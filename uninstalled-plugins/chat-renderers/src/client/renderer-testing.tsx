import '@openatelier/ui/theme.css';
import {
  agentIdSchema,
  hostIdSchema,
  type ChatItem,
  type ChatSessionInfo,
  type JsonValue,
  type PermissionRequest,
} from '@openatelier/sdk';
import {
  createMemoryConfig,
  createTestAppearance,
  createTestChatRenderers,
} from '@openatelier/testkit';
import {
  ChatItemSlot,
  LocaleProvider,
  PendingRequestSlot,
  type ChatItemActions,
  type PendingRequestActions,
} from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, onTestFinished, vi } from 'vitest';
import manifest from '../../plugin.json' with { type: 'json' };
import * as chatRenderers from './index.ts';

const LOCALE = 'zh-CN';
const SESSION: ChatSessionInfo = {
  hostId: hostIdSchema.parse('host-a'),
  agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
  cli: 'claude',
  model: 'opus',
  cwd: '/repo',
  homePath: '/data/tester',
  isDraft: false,
};
/** 条目的公共字段。 */
export const BASE = {
  provider: 'claude',
  turnId: 't1',
  at: '2026-12-05T00:00:00.000Z',
  position: { epoch: 'e1', seqStart: 1, seqEnd: 1 },
} as const;

let scope = createTestChatRenderers().registry.createScope();
let appearanceConfig = createMemoryConfig();

// 每个用例一份登记了自带渲染器的登记表；外观一开始是默认的（深色）
beforeEach(async () => {
  appearanceConfig = createMemoryConfig();
  const { appearance } = createTestAppearance({ config: appearanceConfig });
  const renderers = createTestChatRenderers({ appearance });
  await renderers.install({ manifest, module: chatRenderers, role: 'builtin' });
  scope = renderers.registry.createScope();
});

/** 换外观设置（主题、字号……），画着的渲染器跟着变。 */
export function setAppearance(values: Readonly<Record<string, JsonValue>>): void {
  act(() => appearanceConfig.write('appearance', values));
}

/** 把一段界面画进页面里的一块；用例结束时卸掉。 */
export function show(element: ReactNode): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('section'));
  const root = createRoot(host);
  act(() => root.render(<LocaleProvider locale={LOCALE}>{element}</LocaleProvider>));
  onTestFinished(() => act(() => root.unmount()));
  return host;
}

/** 画一条条目，返回操作的记录和它所在的那一块。 */
export function renderItem(
  item: ChatItem,
  options: { isStreaming?: boolean; isExpanded?: boolean } = {},
) {
  const copy = vi.fn<ChatItemActions['copy']>();
  const setExpanded = vi.fn<ChatItemActions['setExpanded']>();
  const actions: ChatItemActions = { copy, setExpanded };
  const container = show(
    <ChatItemSlot
      scope={scope}
      item={item}
      session={SESSION}
      isStreaming={options.isStreaming ?? false}
      isExpanded={options.isExpanded ?? false}
      actions={actions}
    />,
  );
  return { copy, setExpanded, container };
}

function requestActions() {
  return {
    approve: vi.fn<PendingRequestActions['approve']>(),
    deny: vi.fn<PendingRequestActions['deny']>(),
    answer: vi.fn<PendingRequestActions['answer']>(),
  };
}

/** 画一个待处理请求，返回操作的记录。 */
export function renderRequest(request: PermissionRequest) {
  const actions = requestActions();
  show(<PendingRequestSlot scope={scope} request={request} session={SESSION} actions={actions} />);
  return actions;
}
