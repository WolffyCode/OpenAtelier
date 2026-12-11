// 目录树几份单测共用：一台由测试改状态的假 host，和能由测试推盘上变化的假文件服务
import {
  createFakeFileService,
  type FakeEntrySpec,
  type FakeFileService,
} from '@openatelier/testkit';
import {
  hostIdSchema,
  type Cursor,
  type FsWatchEvent,
  type fsContract,
  type HostConnectionInfo,
  type HostConnections,
  type ServiceProxy,
  type TopicHandle,
  type TopicListener,
} from '@openatelier/sdk';

/** 测试用的 host。 */
export const TEST_HOST = hostIdSchema.parse('host-files');
/** 测试用的主目录。 */
export const TEST_HOME = '/data/tester';

const FAKE_CURSOR: Cursor = { epoch: 'fake', seq: 1 };
const ONLINE: HostConnectionInfo['state'] = 'online';
const CONNECTING: HostConnectionInfo['state'] = 'connecting';
// 树的模型只用到 host 的 get、local、subscribe；别的方法被调到就是测试没想到的用法
const UNUSED_HOST_METHODS = [
  'add',
  'byAddress',
  'whenOnline',
  'list',
  'retryNow',
  'proxy',
] as const;

function connectionOf(state: HostConnectionInfo['state']): HostConnectionInfo {
  return {
    address: 'ws://host-files.test/ws',
    hostId: TEST_HOST,
    state,
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: 'e1',
    hostVersion: '0.0.0',
    services: { fs: { available: true } },
    plugins: null,
    pluginApi: null,
    safeMode: null,
    rejection: null,
  };
}

function fail(name: string): () => never {
  return () => {
    throw new Error(`目录树的测试没想到会调 hosts.${name}`);
  };
}

function unusedHostMethods(): Pick<HostConnections, (typeof UNUSED_HOST_METHODS)[number]> {
  return {
    add: fail('add'),
    byAddress: fail('byAddress'),
    whenOnline: fail('whenOnline'),
    list: fail('list'),
    retryNow: fail('retryNow'),
    proxy: fail('proxy'),
  };
}

/** 假的 `ctx.hosts`：一台本机 host，在不在线由测试用 `setOnline` 改。 */
export function createFakeHosts(isOnline = true) {
  const state = { connection: connectionOf(isOnline ? ONLINE : CONNECTING) };
  const listeners = new Set<() => void>();
  const hosts: HostConnections = {
    ...unusedHostMethods(),
    local: () => state.connection,
    get: (hostId) => (hostId === TEST_HOST ? state.connection : undefined),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const setOnline = (isNowOnline: boolean): void => {
    state.connection = connectionOf(isNowOnline ? ONLINE : CONNECTING);
    for (const listener of listeners) {
      listener();
    }
  };
  return { hosts, setOnline };
}

/** 能推盘上变化的假文件服务：`push` 给订着某个文件夹的推一条；`watched` 是此刻订着的文件夹。 */
export interface WatchableFiles {
  readonly fake: FakeFileService;
  readonly proxy: ServiceProxy<typeof fsContract>;
  push(path: string, event: FsWatchEvent): void;
  watched(): string[];
}

type WatchDirListener = TopicListener<(typeof fsContract)['topics']['watchDir']>;

/** 按给的目录树建一个假文件服务，订阅由测试推变化（testkit 的假服务自己不推）。 */
export function createWatchableFiles(
  entries: Readonly<Record<string, FakeEntrySpec>>,
): WatchableFiles {
  const fake = createFakeFileService({ hostId: TEST_HOST, home: TEST_HOME, entries });
  const listeners = new Map<string, WatchDirListener>();
  function watchDir(
    _topic: 'watchDir',
    args: { readonly path: string },
    listener: WatchDirListener,
  ): TopicHandle {
    listeners.set(args.path, listener);
    return { cursor: () => undefined, close: () => listeners.delete(args.path) };
  }
  const proxy: ServiceProxy<typeof fsContract> = {
    call: (method, input, options) => fake.proxy.call(method, input, options),
    watch: watchDir,
  };
  return {
    fake,
    proxy,
    push: (path, event) => listeners.get(path)?.onEvent(event, FAKE_CURSOR),
    watched: () => [...listeners.keys()].toSorted(),
  };
}
