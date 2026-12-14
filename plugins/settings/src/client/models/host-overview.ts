import {
  defineModel,
  diagnosticsOf,
  hostIdSchema,
  revealCommandOf,
  z,
  type Context,
  type DisplayText,
  type HostId,
  type HostOverview,
  type HostsApi,
  type PluginList,
  type PluginMarketApi,
} from '@openatelier/sdk';
import { messages } from '../messages.ts';
import type { SettingsSearchItem } from '../registry/settings-definitions.ts';
import { installedStatusOf } from './plugin-cards.ts';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';

// 设置的「主机 › 概览」（需求 0288，设置稿第 4.6.2 节）：这台主机的连接和版本、跑着的后台、数据目录、拷贝诊断信息。连接和版本
// 读内核的主机门面，跑着的后台读插件表门面（插件列表归它）；本机连不上时由设置的框架画占位，这一页不挂

/** 这台主机上跑着的一个后台：主机侧的系统插件。 */
export interface HostBackend {
  readonly id: string;
  readonly name: DisplayText;
  readonly version: string;
  /** 跟「界面插件」卡片同一种写法（`installedStatusOf`）；正常在跑是 `null`。 */
  readonly status: string | null;
}

/** 「概览」显示什么。 */
interface HostOverviewState {
  readonly hostId: HostId;
  /** 握手时报的；还没握手过是 `undefined`。 */
  readonly overview: HostOverview | undefined;
  /** 跟这个客户端是不是同一版：是就写「跟软件同一版」。「去更新」本机一直带（设置稿第 4.6.2 节），开到「关于」。 */
  readonly isSameVersion: boolean;
  readonly canRevealData: boolean;
  readonly backends: readonly HostBackend[];
  /** 最近一次没做成的原因；做成了是 `null`。 */
  readonly failure: string | null;
  /** 搜索跳过来要露出来的那一行（需求 0300）。 */
  readonly revealed: RevealedRow;
}

/** 「概览」里能被搜到、能露出来的几行。 */
export const HOST_OVERVIEW_ROWS = {
  connection: 'connection',
  version: 'version',
  dataDirectory: 'dataDirectory',
  diagnostics: 'diagnostics',
} as const;

/**
 * 「主机 › 概览」能搜到的（需求 0300，设置稿第 5 节「主机：连接和状态」）：连接、版本（右边写现在的）、数据目录、拷贝诊断信息，
 * 点了滚到那一行、亮一下。版本取本机 host 握手报的，没连上过不写。
 */
export function hostOverviewSearchItems(hosts: HostsApi): readonly SettingsSearchItem[] {
  const localId = hosts.localId();
  const overview = localId === null ? undefined : hosts.overview(localId);
  const rows = [
    { title: messages.ref('hostConnection'), row: HOST_OVERVIEW_ROWS.connection },
    { title: messages.ref('version'), row: HOST_OVERVIEW_ROWS.version, detail: overview?.version },
    { title: messages.ref('hostDataDirectory'), row: HOST_OVERVIEW_ROWS.dataDirectory },
    { title: messages.ref('hostCopyDiagnostics'), row: HOST_OVERVIEW_ROWS.diagnostics },
  ];
  return rows.map(({ title, row, detail }) => ({ title, detail, path: [], hints: { row } }));
}

/** 「概览」要的：主机门面、插件表门面、软件的版本，和设置自己的「开到某一页」。 */
export interface HostOverviewLinks {
  readonly hosts: HostsApi;
  readonly pluginMarket: PluginMarketApi;
  readonly appVersion: string;
  /** 开到「系统 › 关于」（去更新）、开到「界面插件」里某个插件的详情。 */
  readonly openAbout: () => Promise<void>;
  readonly openPluginDetail: (pluginId: string) => Promise<void>;
}

const params = z.object({ hostId: hostIdSchema });
const NO_INPUT = z.object({});

const HOST_OVERVIEW_COMMANDS = {
  reveal: revealCommandOf(params, REVEAL_ROW_DESCRIPTION),
  revealData: {
    input: NO_INPUT,
    output: z.void(),
    describe: '在访达里显示这台主机的数据目录',
    visibility: 'internal',
    risk: 'safe',
  },
  copyDiagnostics: {
    input: NO_INPUT,
    output: z.void(),
    describe: '拷贝诊断信息：软件版本、插件接口级别、每个装着的插件的版本和状态',
    visibility: 'internal',
    risk: 'read',
  },
  openAbout: {
    input: NO_INPUT,
    output: z.void(),
    describe: '开到「系统 › 关于」去更新',
    visibility: 'internal',
    risk: 'read',
  },
  openBackend: {
    input: z.object({ id: z.string() }),
    output: z.void(),
    describe: '开到这个后台在「界面插件」里的详情',
    visibility: 'internal',
    risk: 'read',
  },
} as const;

/** 跑着的后台：装着的、主机侧有东西的系统插件。 */
export function backendsOf(list: PluginList | undefined): readonly HostBackend[] {
  return (list?.plugins ?? []).flatMap((plugin) => {
    const isHostSystemPlugin = plugin.kind === 'system' && plugin.hasHost;
    if (!isHostSystemPlugin || plugin.version === undefined) {
      return [];
    }
    const status = installedStatusOf(plugin);
    return [{ id: plugin.id, name: plugin.name, version: plugin.version, status }];
  });
}

function errorTextOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stateOf(
  links: HostOverviewLinks,
  hostId: HostId,
  kept: Pick<HostOverviewState, 'failure' | 'revealed'>,
): HostOverviewState {
  const overview = links.hosts.overview(hostId);
  return {
    hostId,
    overview,
    isSameVersion: overview?.version === links.appVersion,
    canRevealData: links.hosts.canRevealDataDirectory(hostId),
    backends: backendsOf(links.pluginMarket.view().list),
    ...kept,
  };
}

/** 「主机 › 概览」的模型；参数是对着哪台主机（现在只有本机）。 */
export function createHostOverviewModel(links: HostOverviewLinks) {
  const { hosts, pluginMarket } = links;
  return defineModel({
    type: 'openatelier.settings/host-overview',
    params,
    commands: HOST_OVERVIEW_COMMANDS,
    create(ctx: Context, { hostId }: z.output<typeof params>) {
      const state = stateOf(links, hostId, { failure: null, revealed: NOTHING_REVEALED });
      return {
        state,
        commands: {
          reveal: ({ hints }, { getState, setState }) =>
            setState({ ...getState(), revealed: revealRow(getState().revealed, hints) }),
          revealData: (_input, { getState, setState }) => {
            try {
              hosts.revealDataDirectory(hostId);
            } catch (error) {
              setState({ ...getState(), failure: errorTextOf(error) });
            }
          },
          copyDiagnostics: async (_input, { getState, setState }) => {
            const clipboard = ctx.get('clipboard');
            if (clipboard === undefined) {
              return;
            }
            try {
              await clipboard.writeText(diagnosticsOf(pluginMarket.view().list));
            } catch (error) {
              setState({ ...getState(), failure: errorTextOf(error) });
            }
          },
          openAbout: () => links.openAbout(),
          openBackend: ({ id }) => links.openPluginDetail(id),
        },
        start: (self) => {
          const update = (): void => self.setState(stateOf(links, hostId, self.getState()));
          self.signal.onCancel(hosts.subscribe(update));
          self.signal.onCancel(pluginMarket.subscribe(update));
        },
      };
    },
  });
}
