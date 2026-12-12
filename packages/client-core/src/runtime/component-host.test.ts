// 内核的组件宿主（需求 0264、0273）：按 id 建组件的模型、管它的一生；组件发的打开请求按模型的 fiber 交回挂它的一方
import {
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type Context,
  type OpenRequest,
  type TabId,
  createCardId,
  createTabId,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { PluginTable } from '../plugins/plugin-table.ts';
import { TEST_APP, testRegistryEntryOf } from '../plugins/testing.ts';
import { createMemoryPage } from '../storage/memory-platform.ts';
import type { ComponentHostCallbacks } from '@openatelier/sdk';
import type { MountInput } from './component-host.ts';
import { registerTestCards } from './testing.ts';
import { startWorkbench } from './workbench-runtime.ts';

const KIND = 'openatelier.test/file';
const REQUEST: OpenRequest = { kind: KIND, target: { path: 'a.txt' } };
const COMPONENT_ID = 'openatelier.test/probe';

/** 一份宿主回调：收到什么记进 `calls`，前面写上是哪一方。 */
function recordingHost(name: string, calls: string[]): ComponentHostCallbacks {
  return {
    open: {
      request: (request) => {
        calls.push(`${name} request ${request.kind}`);
        return Promise.resolve({ status: 'rejected', reason: 'no-acceptor' });
      },
      locate: (kind) => {
        calls.push(`${name} locate ${kind}`);
        return [];
      },
      focus: () => {
        calls.push(`${name} focus`);
        return Promise.resolve({ status: 'rejected', reason: 'not-found' });
      },
    },
  };
}

function probeComponent(behavior: { shouldFail: () => boolean }) {
  const spies = { activate: vi.fn<() => void>(), deactivate: vi.fn<() => void>() };
  const model = defineModel({
    type: COMPONENT_ID,
    params: z.object({}),
    commands: {},
    create(_ctx: Context, _params: Record<string, never>) {
      if (behavior.shouldFail()) {
        throw new Error('create 坏了');
      }
      return { state: {}, commands: {}, ...spies };
    },
  });
  const component = defineComponent({
    model,
    views: { web: { platform: 'web' } },
    tab: { title: () => '探针', icon: () => 'square', isDirty: () => false },
  });
  return { component, spies };
}

const probeCard = defineCardType({
  id: COMPONENT_ID,
  title: '探针',
  icon: 'square',
  color: 'yellow',
  defaultSize: { w: 4, h: 4 },
  component: COMPONENT_ID,
});

async function setUp(options: { readonly isRegistered?: boolean } = {}) {
  const root = new RootContext();
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '画布 1', icon: 'code' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
  });
  const behavior = { shouldFail: () => false };
  const { component, spies } = probeComponent(behavior);
  const register = () => registerTestCards(root, { component, cardType: probeCard });
  if (options.isRegistered !== false) {
    await register();
  }
  const host = runtime.componentHost;
  const mount = (calls: string[], name = '挂的一方', tabId: TabId = createTabId()) => {
    const input: MountInput = {
      tabId,
      componentId: COMPONENT_ID,
      params: {},
      host: recordingHost(name, calls),
    };
    return { tabId, mounted: host.mount(input) };
  };
  return { root, host, behavior, spies, register, mount, pluginTable: runtime.pluginTable };
}

describe('组件宿主管模型的一生', () => {
  test('挂上就建模型；打开请求交给挂它的一方，模型里再起的 fiber 也认得出；撤掉以后认不出', async () => {
    const { host, mount } = await setUp();
    const calls: string[] = [];
    const onCanvas = mount(calls, '画布');
    const inSettings = mount(calls, '设置');
    const canvasModel = await host.whenReady(onCanvas.tabId);
    const settingsModel = await host.whenReady(inSettings.tabId);
    if (canvasModel === undefined || settingsModel === undefined) {
      throw new Error('模型应该建好了');
    }
    const inner = await new Promise<Context>((resolve) => {
      canvasModel.context.plugin({ name: 'tester.inner', apply: (ctx: Context) => resolve(ctx) });
    });

    await inner.open.request(REQUEST);
    settingsModel.context.open.locate(KIND, { path: 'a.txt' });
    await settingsModel.context.open.focus(createCardId(), createTabId());
    expect(calls).toEqual([`画布 request ${KIND}`, `设置 locate ${KIND}`, '设置 focus']);

    inSettings.mounted.release('closed');
    expect(host.content(inSettings.tabId)).toBeUndefined();
    const { open } = settingsModel.context;
    await expect(open.request(REQUEST)).rejects.toThrow('认不出打开请求是哪个页签发起的');
    expect(() => open.locate(KIND, {})).toThrow('认不出');
    await expect(open.focus(createCardId(), createTabId())).rejects.toThrow('认不出');
  });

  test('不在任何组件模型里调打开：认不出是哪个页签发起的', async () => {
    const { root } = await setUp();
    const outside = await new Promise<Context>((resolve) => {
      root.plugin({
        name: 'tester.outside',
        inject: ['open'],
        apply: (ctx: Context) => resolve(ctx),
      });
    });
    await expect(outside.open.request(REQUEST)).rejects.toThrow('认不出打开请求是哪个页签发起的');
    expect(() => outside.open.locate(KIND, {})).toThrow('认不出');
  });

  test('同一个 id 挂两次被拒', async () => {
    const { mount } = await setUp();
    const { tabId } = mount([]);
    expect(() => mount([], '又一方', tabId)).toThrow('已经挂着了');
  });

  test('建失败了是 failed；重试按现在的组件再建一遍', async () => {
    const { host, behavior, mount } = await setUp();
    behavior.shouldFail = () => true;
    const { tabId } = mount([]);
    await expect(host.whenReady(tabId)).resolves.toBeUndefined();
    expect(host.content(tabId)?.status).toBe('failed');

    behavior.shouldFail = () => false;
    host.retry(tabId);
    await expect(host.whenReady(tabId)).resolves.toBeDefined();
    expect(host.content(tabId)?.status).toBe('ready');
  });

  test('组件没挂上是占位，挂上了就建，卸掉了又回到占位', async () => {
    const { host, register, mount } = await setUp({ isRegistered: false });
    const { tabId } = mount([]);
    expect(host.content(tabId)?.status).toBe('missing-component');

    const unregister = await register();
    await expect(host.whenReady(tabId)).resolves.toBeDefined();

    await unregister();
    expect(host.content(tabId)?.status).toBe('missing-component');
  });

  test('组件没挂上的卡跟着插件表换占位：注册表后到就触发（不请主机），起不来、起好了却没登记都跟着写（需求 0255）', async () => {
    const { host, mount, pluginTable } = await setUp({ isRegistered: false });
    const { tabId } = mount([]);
    expect(host.content(tabId)?.status).toBe('missing-component');
    const requests = vi.fn<(condition: string, hostIds: readonly string[]) => void>();
    pluginTable.onRequest(requests);
    const entry = testRegistryEntryOf({
      id: 'openatelier.test',
      components: [COMPONENT_ID],
      apply: () => undefined,
    });
    pluginTable.apply([{ entry, hostId: null }]);
    expect(requests).toHaveBeenCalledWith(`component:${COMPONENT_ID}`, []);
    expect(host.content(tabId)?.status).toBe('plugin-starting');
    const diagnostic = { code: 'apply-failed', params: { message: '坏了' } };
    pluginTable.setPageStatus(entry.id, { phase: 'failed', diagnostic });
    expect(host.content(tabId)).toMatchObject({ status: 'plugin-failed', diagnostic });
    // 起好了却没登记它：算结束，等这张卡的不再挂着
    pluginTable.setPageStatus(entry.id, { phase: 'started' });
    expect(host.content(tabId)?.status).toBe('component-unregistered');
    await expect(host.whenReady(tabId)).resolves.toBeUndefined();
  });

  test('露没露着先记下，建好了照着办；之后跟着暂停、恢复', async () => {
    const { host, spies, mount } = await setUp();
    const { tabId, mounted } = mount([]);
    mounted.setActive(true);
    const model = await host.whenReady(tabId);
    expect(model?.isActive).toBe(true);

    mounted.setActive(false);
    expect(model?.isActive).toBe(false);
    expect(spies.deactivate).toHaveBeenCalled();
    mounted.setActive(true);
    expect(model?.isActive).toBe(true);
  });

  test('建好之前撤掉：等的人拿到 undefined', async () => {
    const { host, mount } = await setUp();
    const { tabId, mounted } = mount([]);
    const waiting = host.whenReady(tabId);
    mounted.release('reload');
    await expect(waiting).resolves.toBeUndefined();
    expect(host.content(tabId)).toBeUndefined();
  });
});
