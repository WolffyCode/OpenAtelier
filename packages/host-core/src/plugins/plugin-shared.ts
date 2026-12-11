import { isConfigDefinition } from '@openatelier/config';
import { isStatesDeclaration, type PluginDiagnostic } from '@openatelier/sdk';
import type { HostConfigService } from '../config/host-config.ts';
import { messageOf } from '../remote/errors.ts';
import type { HostStateService } from '../state/host-state.ts';

/** 登记插件声明的两个服务（配置分类归配置服务，状态归状态服务），和读 `shared.js` 的函数（没有这一部分是 undefined）。 */
export interface PluginSharedParts {
  readonly config: HostConfigService;
  readonly state: HostStateService;
  readonly load: (() => Promise<unknown>) | undefined;
}

type SharedField = 'config' | 'states';

/** `shared/` 里的一样声明登记到哪一步了：登记好了拿着撤销函数，登记不上带着诊断。 */
interface Half {
  unregister: (() => Promise<void>) | undefined;
  problem: PluginDiagnostic | undefined;
}

// 按登记的先后；撤、重来的时候倒着走
const FIELDS: readonly SharedField[] = ['config', 'states'];
const FIELDS_IN_REVERSE: readonly SharedField[] = ['states', 'config'];

function newHalves(): Record<SharedField, Half> {
  return {
    config: { unregister: undefined, problem: undefined },
    states: { unregister: undefined, problem: undefined },
  };
}

function exportOf(shared: unknown, field: SharedField): unknown {
  const hasExport = typeof shared === 'object' && shared !== null && Object.hasOwn(shared, field);
  return hasExport ? Reflect.get(shared, field) : undefined;
}

// 没导出 config、却用别的名字导出了 defineConfig 的声明：host 只按 config 登记，不报的话配置分类没登记、读写都悄悄落空
function misnamedConfigOf(shared: unknown): PluginDiagnostic | undefined {
  if (typeof shared !== 'object' || shared === null) {
    return undefined;
  }
  const misnamed = Object.entries(shared).find(([, value]) => isConfigDefinition(value));
  if (misnamed === undefined) {
    return undefined;
  }
  return {
    code: 'invalid-manifest',
    params: { field: 'config', message: `配置声明要用导出名 config，现在叫 ${misnamed[0]}` },
  };
}

/**
 * 插件在 `shared.js` 里导出的声明——配置分类 `config`、状态 `states`——跟着插件启停登记，独立于后台部分的 fiber、
 * 失败计数和诊断（需求 0109、0110）。`shared` 只读一次，两样各管各的：一样写坏了只坏这一样，插件照装。
 * 由插件服务串行调用。
 */
export class PluginShared {
  private readonly id: string;
  private readonly parts: PluginSharedParts;
  private hasLoaded = false;
  private isLoading = false;
  /** 读出来的 `shared` 模块；没读过、读失败时是 `undefined`。 */
  private shared: unknown;
  /** `shared` 本身读不出来（import 抛错、声明在定义时就抛错）；读出来了是 `undefined`。 */
  private loadFailure: PluginDiagnostic | undefined;
  private halves: Record<SharedField, Half> = newHalves();

  constructor(id: string, parts: PluginSharedParts) {
    this.id = id;
    this.parts = parts;
  }

  /** 声明已经有了确定结果（包括失败或者没声明）：客户端这时才能开始用。 */
  isReady(): boolean {
    return this.hasLoaded && !this.isLoading;
  }

  diagnostics(): readonly PluginDiagnostic[] {
    const halves = FIELDS.map((field) => this.halves[field].problem);
    return [this.loadFailure, ...halves].filter(
      (problem): problem is PluginDiagnostic => problem !== undefined,
    );
  }

  async start(): Promise<void> {
    if (this.hasLoaded) {
      return;
    }
    this.hasLoaded = true;
    const { id } = this;
    const loadShared = this.parts.load;
    if (loadShared === undefined) {
      return;
    }
    this.isLoading = true;
    let shared: unknown;
    try {
      shared = await loadShared();
    } catch (error) {
      // 读不出 `shared` 本身：两样都谈不上登记
      this.loadFailure = {
        code: 'load-failed',
        params: { field: 'shared', message: messageOf(error) },
      };
      this.isLoading = false;
      return;
    }
    this.shared = shared;
    try {
      for (const field of FIELDS) {
        await this.registerHalf(field, id, shared);
      }
    } finally {
      this.isLoading = false;
    }
  }

  async stop(): Promise<void> {
    // 先记下「没加载」、换上一张空表：撤到一半的时候又该跑了，下一次 start 会重新读 shared、往空表里登记，
    // 跟这里正在撤的旧登记互不相干
    this.hasLoaded = false;
    this.shared = undefined;
    this.loadFailure = undefined;
    const halvesToStop = this.halves;
    this.halves = newHalves();
    for (const field of FIELDS_IN_REVERSE) {
      await halvesToStop[field].unregister?.();
    }
  }

  /**
   * 重新加载登记失败了的声明。只重来失败的那一样：登记好了的不撤（0109 定的：重新加载不撤分类，订阅方不被
   * 重置）。`shared` 本身读不出来的再读一次；读出来了、只是某一样登记不上的，不再读第二遍。
   * 没有失败过的什么都不做：后台半重起不撤登记。
   */
  async retry(): Promise<void> {
    if (!this.hasLoaded) {
      return;
    }
    if (this.loadFailure !== undefined) {
      await this.stop();
      await this.start();
      return;
    }
    const { id } = this;
    for (const field of FIELDS_IN_REVERSE) {
      if (this.halves[field].problem !== undefined) {
        this.halves[field].problem = undefined;
        await this.registerHalf(field, id, this.shared);
      }
    }
  }

  // 已经登记好的那一样不动；登记不上只记诊断，这一份不登记，插件照装
  private async registerHalf(field: SharedField, id: string, shared: unknown): Promise<void> {
    const half = this.halves[field];
    if (half.unregister !== undefined) {
      return;
    }
    const exported = exportOf(shared, field);
    // 两样的登记函数类型不一样，按是哪一样分开调
    half.problem =
      field === 'config'
        ? await this.registerConfig(id, exported, shared)
        : await this.registerStates(id, exported);
  }

  private async registerConfig(
    id: string,
    config: unknown,
    shared: unknown,
  ): Promise<PluginDiagnostic | undefined> {
    if (config === undefined) {
      return misnamedConfigOf(shared);
    }
    if (!isConfigDefinition(config)) {
      return {
        code: 'invalid-manifest',
        params: { field: 'config', message: '配置声明必须由 defineConfig 创建' },
      };
    }
    if (config.category !== id) {
      return {
        code: 'invalid-manifest',
        params: { field: 'config', message: `配置分类 ${config.category} 不等于插件 id ${id}` },
      };
    }
    return this.registered('config', () => this.parts.config.register(config));
  }

  // 没导出 states 就是没有状态，不报；导出的不是 defineState 给的声明、名字重复，整份不登记
  private async registerStates(id: string, states: unknown): Promise<PluginDiagnostic | undefined> {
    if (states === undefined) {
      return undefined;
    }
    if (!isStatesDeclaration(states)) {
      return { code: 'invalid-manifest', params: { field: 'states' } };
    }
    return this.registered('states', () => this.parts.state.register(id, states));
  }

  private async registered(
    field: SharedField,
    register: () => Promise<() => Promise<void>>,
  ): Promise<PluginDiagnostic | undefined> {
    try {
      this.halves[field].unregister = await register();
      return undefined;
    } catch (error) {
      return { code: 'load-failed', params: { field, message: messageOf(error) } };
    }
  }
}
