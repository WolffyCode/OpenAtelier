import {
  apiCompatibilityOf,
  fullVersionOf,
  isReservedPluginId,
  type DisplayText,
  type PluginDiagnostic,
  type PluginManifest,
  type PluginRole,
  type PluginState,
  type ReleaseChannel,
} from '@openatelier/sdk';
import type { PluginCandidate } from './plugin-candidates.ts';

/** 软件这次跑在哪个通道、带什么构建信息：插件的完整版本号跟着它。 */
export interface ReleaseInfo {
  readonly channel: ReleaseChannel;
  readonly build: string | null;
}

/** 一个插件装之前就定下来的事：是谁、什么角色、完整版本号、能不能装，和清单里查出来的诊断。 */
export interface PluginEntry {
  readonly candidate: PluginCandidate;
  readonly name: DisplayText;
  readonly role: PluginRole;
  /** 完整版本号；清单读不出时是空串。 */
  readonly version: string;
  readonly manifest: PluginManifest | undefined;
  /** 装不了时的状态：清单写错、格式太新、接口级别太高、冒用保留的命名空间。能装是 undefined。 */
  readonly blocked: Extract<PluginState, 'failed' | 'incompatible'> | undefined;
  readonly diagnostics: readonly PluginDiagnostic[];
}

function roleOf(candidate: PluginCandidate): PluginRole {
  return candidate.bundled?.role ?? 'third-party';
}

/**
 * 读一个候选：清单不能装的按清单给的状态；能装的再查插件接口级别（太高 `incompatible`）和命名空间（第三方用了
 * `openatelier.` 开头的 id，`failed`）。
 */
export function entryOf(candidate: PluginCandidate, release: ReleaseInfo): PluginEntry {
  const role = roleOf(candidate);
  const { reading } = candidate;
  if (!reading.ok) {
    return {
      candidate,
      name: candidate.id,
      role,
      version: '',
      manifest: undefined,
      blocked: reading.state,
      diagnostics: reading.diagnostics,
    };
  }
  const { manifest } = reading;
  const base = {
    candidate,
    name: manifest.name,
    role,
    version: fullVersionOf(manifest.version, release),
    manifest,
  };
  const incompatibility = apiCompatibilityOf({ required: manifest.engines.api });
  if (incompatibility !== null) {
    return {
      ...base,
      blocked: 'incompatible',
      diagnostics: [...reading.diagnostics, incompatibility],
    };
  }
  const isImpostor = role === 'third-party' && isReservedPluginId(manifest.id);
  if (isImpostor) {
    const reserved: PluginDiagnostic = { code: 'reserved-namespace', params: { id: manifest.id } };
    return { ...base, blocked: 'failed', diagnostics: [...reading.diagnostics, reserved] };
  }
  return { ...base, blocked: undefined, diagnostics: reading.diagnostics };
}
