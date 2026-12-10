import { WORKBENCH_STORAGE_VERSION } from '@openatelier/client-core';
import { parseVersion, PLUGIN_API_LEVEL, PLUGIN_API_MIN_LEVEL } from '@openatelier/sdk';
import {
  APP_INFO_FORMAT,
  type AppBuildInfo,
  RELEASE_IDENTITIES,
  type ReleaseKeys,
} from '../desktop-bridge.ts';

// 这次构建的 app.json 怎么填（需求 0182）；格式在 desktop-bridge.ts 定义，Mac 客户端的主进程按那边读

const JSON_INDENT = 2;

/** 这次构建的 app.json：通道由版本号定，身份按通道查表。 */
export function appBuildInfoOf(input: {
  readonly version: string;
  readonly commit: string;
  readonly builtAt: string;
  readonly hasTestHooks: boolean;
  readonly releaseKeys: ReleaseKeys | null;
}): AppBuildInfo {
  const { channel } = parseVersion(input.version);
  return {
    format: APP_INFO_FORMAT,
    version: input.version,
    channel,
    commit: input.commit,
    builtAt: input.builtAt,
    identity: RELEASE_IDENTITIES[channel],
    pluginApi: { level: PLUGIN_API_LEVEL, minLevel: PLUGIN_API_MIN_LEVEL },
    dataFormats: { canvas: WORKBENCH_STORAGE_VERSION },
    hasTestHooks: input.hasTestHooks,
    releaseKeys: input.releaseKeys,
  };
}

export function appBuildInfoSource(info: AppBuildInfo): string {
  return `${JSON.stringify(info, null, JSON_INDENT)}\n`;
}
