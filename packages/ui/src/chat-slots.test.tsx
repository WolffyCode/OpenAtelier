import {
  agentIdSchema,
  defineChatRenderer,
  defineComposerControl,
  hostIdSchema,
  type ChatItem,
  type ChatRendererDefinition,
  type ChatRenderScope,
  type ChatSessionInfo,
  type ComposerControlDefinition,
  type ProviderChoice,
} from '@openatelier/sdk';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { ChatItemSlot, ComposerControls } from './chat-slots.tsx';
import { chatItemView, composerControlView, pendingRequestView } from './chat-views.ts';
import { LocaleProvider } from './i18n.tsx';

const LOCALE = 'zh-CN';
const TOOLBAR = 'toolbar';
const SESSION: ChatSessionInfo = {
  hostId: hostIdSchema.parse('host-a'),
  agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
  cli: 'claude',
  model: null,
  cwd: null,
  homePath: null,
  isDraft: true,
};
const ITEM: ChatItem = {
  id: 'seq:1',
  kind: 'message.assistant',
  provider: 'claude',
  turnId: null,
  at: '2026-12-05T00:00:00.000Z',
  position: { epoch: 'e1', seqStart: 1, seqEnd: 1 },
  data: { text: '你好' },
};
const ACTIONS = {
  copy: vi.fn<(text: string) => void>(),
  setExpanded: vi.fn<(isExpanded: boolean) => void>(),
};
const EMPTY_DRAFT = '';

function Labelled(label: string) {
  return function LabelledView(): ReactNode {
    return <span>{label}</span>;
  };
}

function Throwing(): ReactNode {
  throw new Error('画不出来');
}

function renderer(id: string, view: ChatRendererDefinition['view']): ChatRendererDefinition {
  return defineChatRenderer({ id, match: { kind: '*', versions: [1] }, view });
}

// 一个按脚本给候选的渲染范围：替换候选时像登记表那样加序号、通知
function scriptedScope(
  initial: readonly ChatRendererDefinition[],
  controls: readonly ComposerControlDefinition[] = [],
) {
  let candidates = initial;
  let revision = 0;
  const listeners = new Set<() => void>();
  const reportFailure = vi.fn<ChatRenderScope['reportFailure']>();
  const reportControlFailure = vi.fn<ChatRenderScope['reportControlFailure']>();
  const scope: ChatRenderScope = {
    candidatesFor: () => candidates,
    reportFailure,
    reportControlFailure,
    controlsFor: () => controls,
    setPreferences: () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    revision: () => revision,
    dispose: () => undefined,
  };
  const replace = (next: readonly ChatRendererDefinition[]) => {
    candidates = next;
    revision += 1;
    act(() => listeners.forEach((listener) => listener()));
  };
  return { scope, replace, reportFailure, reportControlFailure };
}

function render(element: ReactNode): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<LocaleProvider locale={LOCALE}>{element}</LocaleProvider>));
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

describe('条目的渲染槽', () => {
  test('候选的视图不是条目视图（包错了）时跳过它，用下一个', async () => {
    const { scope } = scriptedScope([
      renderer('alice.r/wrong', { web: pendingRequestView(Labelled('包错了')) }),
      renderer('alice.r/right', { web: chatItemView(Labelled('条目视图')) }),
    ]);

    render(
      <ChatItemSlot
        scope={scope}
        item={ITEM}
        session={SESSION}
        isStreaming
        isExpanded={false}
        actions={ACTIONS}
      />,
    );

    await expect.element(page.getByText('条目视图')).toBeVisible();
    expect(page.getByText('包错了').elements()).toHaveLength(0);
  });

  test('出错时报给渲染范围、换下一个；外面没有兜底时候选用完就什么都不画，只留出错提示', async () => {
    const throwing = renderer('alice.r/throwing', { web: chatItemView(Throwing) });
    const { scope, reportFailure } = scriptedScope([throwing]);

    const container = render(
      <ChatItemSlot
        scope={scope}
        item={ITEM}
        session={SESSION}
        isStreaming
        isExpanded={false}
        actions={ACTIONS}
      />,
    );

    await expect.element(page.getByText('alice.r/throwing 出错了，已换成原样显示')).toBeVisible();
    expect(reportFailure).toHaveBeenCalledWith(
      throwing,
      expect.objectContaining({ kind: 'message.assistant' }),
      expect.any(Error),
    );
    expect(container.textContent).toBe('alice.r/throwing 出错了，已换成原样显示画不出来');
  });

  test('渲染范围通知重新匹配时换成新的候选', async () => {
    const { scope, replace } = scriptedScope([
      renderer('alice.r/old', { web: chatItemView(Labelled('旧的')) }),
    ]);
    render(
      <ChatItemSlot
        scope={scope}
        item={ITEM}
        session={SESSION}
        isStreaming
        isExpanded={false}
        actions={ACTIONS}
      />,
    );
    await expect.element(page.getByText('旧的')).toBeVisible();

    replace([renderer('alice.r/new', { web: chatItemView(Labelled('新的')) })]);

    await expect.element(page.getByText('新的')).toBeVisible();
  });
});

describe('输入区插槽', () => {
  test('控件按给的顺序画；出错的只隐藏它自己并报给渲染范围；视图包错的不画', async () => {
    const broken = defineComposerControl({
      id: 'alice.c/broken',
      slot: TOOLBAR,
      view: { web: composerControlView(Throwing) },
    });
    const controls = [
      defineComposerControl({
        id: 'alice.c/a',
        slot: TOOLBAR,
        view: { web: composerControlView(Labelled('甲')) },
      }),
      broken,
      defineComposerControl({
        id: 'alice.c/wrong',
        slot: TOOLBAR,
        view: { web: chatItemView(Labelled('包错了')) },
      }),
      defineComposerControl({
        id: 'alice.c/b',
        slot: TOOLBAR,
        view: { web: composerControlView(Labelled('乙')) },
      }),
    ];
    const { scope, reportControlFailure } = scriptedScope([], controls);

    const container = render(
      <ComposerControls
        scope={scope}
        slot={TOOLBAR}
        session={SESSION}
        draftText={EMPTY_DRAFT}
        choice={null}
        isSwitchStaged={false}
        providers={null}
        recallChoice={() => null}
        recallCli={() => null}
        actions={{
          insertText: vi.fn<(text: string) => void>(),
          setChoice: vi.fn<(choice: ProviderChoice) => void>(),
        }}
      />,
    );

    await expect.element(page.getByText('乙')).toBeVisible();
    expect(container.textContent).toBe('甲乙');
    expect(reportControlFailure).toHaveBeenCalledWith(broken, expect.any(Error));
  });
});
