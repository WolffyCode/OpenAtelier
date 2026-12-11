// 选择器模型测试共用：起一个连着假文件服务的选择器模型，等它读完目录
import {
  hostIdSchema,
  type HostConnectionInfo,
  type HostConnections,
  type HostId,
  type OverlayService,
  type PickOptions,
  type Place,
} from '@openatelier/sdk';
import {
  createFakeFileService,
  createMemoryState,
  createRecordingClipboard,
  createTestModel,
  type FakeEntrySpec,
  type FakeTag,
  type MemoryState,
  type RecordingClipboard,
} from '@openatelier/testkit';
import { expect, vi } from 'vitest';
import type { PickerClipboardSlot } from './picker-clipboard.ts';
import { createPickerModel } from './picker.ts';

export const hostId = hostIdSchema.parse('host-a');
export const otherHostId = hostIdSchema.parse('host-b');
export const HOME = '/data/tester';
export const DEV = `${HOME}/Developer`;

/** 假的弹层服务：记下模型交回的结果和取消。 */
function recordOverlays() {
  const resolved: unknown[] = [];
  const cancels: string[] = [];
  const overlays: OverlayService = {
    register: () => () => Promise.resolve(),
    open: () => Promise.resolve(null),
    resolve: (result) => {
      resolved.push(result);
    },
    cancel: () => {
      cancels.push('cancel');
    },
  };
  return { overlays, resolved, cancels };
}

function connectionOf(id: HostId, isLocal: boolean): HostConnectionInfo {
  return {
    address: `ws://${id}/ws`,
    hostId: id,
    state: 'online',
    isLocal,
    nextRetryAt: null,
    hostEpoch: 'epoch',
    hostVersion: '0.0.0',
    services: {},
    plugins: null,
    pluginApi: null,
    safeMode: null,
    rejection: null,
  };
}

function notUsed(): never {
  throw new Error('选择器的测试用不到');
}

/** 假的到各台 host 的连接：只有列出连接和订阅变化，选择器只用这两样。 */
export function fakeHosts(ids: readonly HostId[]): HostConnections {
  const connections = ids.map((id, index) => connectionOf(id, index === 0));
  return {
    add: notUsed,
    get: (id) => connections.find((each) => each.hostId === id),
    byAddress: (address) => connections.find((each) => each.address === address),
    local: () => connections[0],
    whenOnline: notUsed,
    list: () => connections,
    subscribe: () => () => undefined,
    retryNow: notUsed,
    proxy: notUsed,
  };
}

/**
 * {@link openPicker} 的搭建：目录树、访达侧栏的个人收藏和标签、插件状态（记忆）、选择器自己的剪贴板、系统剪贴板、延迟、
 * 连着哪几台电脑、给不给图标。几个选择器要共用记忆、剪贴板时传同一份。
 */
export interface PickerSetup {
  readonly entries?: Readonly<Record<string, FakeEntrySpec>>;
  readonly favorites?: readonly Place[];
  readonly tags?: readonly FakeTag[];
  readonly state?: MemoryState;
  readonly clipboard?: PickerClipboardSlot;
  readonly systemClipboard?: Pick<RecordingClipboard, 'clipboard'>;
  readonly delayMs?: number;
  readonly hosts?: HostConnections;
  /** 假后台给不给图标；不给时跟不是 Mac 的 host 一样。 */
  readonly hasIcons?: boolean;
}

/** 照搭建起 `hostId` 那台的假文件服务：目录树、个人收藏、标签、延迟、给不给图标。 */
function fakeFilesOf(setup: PickerSetup) {
  return createFakeFileService({
    hostId,
    home: HOME,
    entries: setup.entries ?? {},
    delayMs: setup.delayMs ?? 0,
    ...(setup.favorites === undefined ? {} : { favorites: setup.favorites }),
    ...(setup.tags === undefined ? {} : { tags: setup.tags }),
    ...(setup.hasIcons === undefined ? {} : { hasIcons: setup.hasIcons }),
  });
}

/** 起一个选择器模型：用法是选目录、读 `hostId` 那台的假文件服务，`options` 覆盖默认的入参。 */
export async function openPicker(options: Partial<PickOptions> = {}, setup: PickerSetup = {}) {
  const files = fakeFilesOf(setup);
  const recorded = recordOverlays();
  const state = setup.state ?? createMemoryState();
  const clipboard = setup.clipboard ?? { current: null };
  const systemClipboard = setup.systemClipboard ?? createRecordingClipboard();
  const params: PickOptions = {
    hostId,
    mode: 'directory',
    title: '添加项目',
    confirmLabel: '添加',
    ...options,
  };
  const model = await createTestModel(createPickerModel(clipboard), params, {
    fs: files.proxy,
    overlays: recorded.overlays,
    state,
    clipboard: systemClipboard.clipboard,
    ...(setup.hosts === undefined ? {} : { hosts: setup.hosts }),
  });
  return { model, files, state, clipboard, ...recorded };
}

/** 一个开着的选择器模型。 */
export type Picker = Awaited<ReturnType<typeof openPicker>>['model'];

/** 等当前目录读完（或者读失败）；给了 `path` 时还要是这个目录。 */
export async function settled(model: Picker, path?: string) {
  await vi.waitFor(() => {
    const { listing } = model.getState();
    expect(['complete', 'failed']).toContain(listing.status);
    expect(listing.path).toBe(path ?? listing.path);
  });
  return model.getState();
}

/** 列表里每一行的名字，按显示的先后。 */
export function names(model: Picker): string[] {
  return model.getState().rows.map((row) => row.entry.name);
}

/** 选中了哪些路径。 */
export function selected(model: Picker): string[] {
  return [...model.getState().selection.selected];
}
