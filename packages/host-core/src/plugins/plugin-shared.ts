import { isConfigDefinition } from '@openatelier/config';
import { isStatesDeclaration, type PluginDiagnostic } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import type { HostConfigService } from '../config/host-config.ts';
import { messageOf } from '../remote/errors.ts';
import type { HostStateService } from '../state/host-state.ts';

/**
 * 登记插件声明的两个服务（配置分类归配置服务，状态归状态服务）、读 `shared.js` 的函数（没有这一部分是 undefined），和登记不上时
 * 写警告的地方。
 */
interface PluginSharedParts {
  readonly config: HostConfigService;
  readonly state: HostStateService;
  readonly load: (() => Promise<unknown>) | undefined;
  readonly logger: Pick<Logger, 'warn'>;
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
  /** `shared` 本身读不出来（import 抛错、声明在定义时就抛错）；读出来了是 `undefined`。 */
  private loadFailure: PluginDiagnostic | undefined;
  private halves: Record<SharedField, Half> = newHalves();

  constructor(id: string, parts: PluginSharedParts) {
    this.id = id;
    this.parts = parts;
  }

  /** 登记不上的（`shared` 本身读不出，或者哪一样声明坏了）：插件服务把它们算进插件「运行中的问题」，列表的 `problem` 写它。 */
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
    let shared: unknown;
    try {
      shared = await loadShared();
    } catch (error) {
      // 读不出 `shared` 本身：两样都谈不上登记
      this.loadFailure = {
        code: 'load-failed',
        params: { field: 'shared', message: messageOf(error) },
      };
      this.warn(this.loadFailure);
      return;
    }
    for (const field of FIELDS) {
      await this.registerHalf(field, id, shared);
    }
  }

  async stop(): Promise<void> {
    // 先记下「没加载」、换上一张空表：撤到一半的时候又该跑了，下一次 start 会重新读 shared、往空表里登记，
    // 跟这里正在撤的旧登记互不相干
    this.hasLoaded = false;
    this.loadFailure = undefined;
    const halvesToStop = this.halves;
    this.halves = newHalves();
    for (const field of FIELDS_IN_REVERSE) {
      await halvesToStop[field].unregister?.();
    }
  }

  // 登记不上只记诊断、写一条警告，这一份不登记，插件照装
  private async registerHalf(field: SharedField, id: string, shared: unknown): Promise<void> {
    const exported = exportOf(shared, field);
    // 两样的登记函数类型不一样，按是哪一样分开调
    const problem =
      field === 'config'
        ? await this.registerConfig(id, exported, shared)
        : await this.registerStates(id, exported);
    this.halves[field].problem = problem;
    if (problem !== undefined) {
      this.warn(problem);
    }
  }

  private warn(problem: PluginDiagnostic): void {
    this.parts.logger.warn(
      '插件 %s 的 shared.js 有一样没登记上：%s',
      this.id,
      JSON.stringify(problem),
    );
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
