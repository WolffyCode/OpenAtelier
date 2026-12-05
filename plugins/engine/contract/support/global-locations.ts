/**
 * 用户全局位置的快照：引擎会往这些地方写技能、hooks、设置（技能同步、终端 hooks 打开时）。测试里它们都在
 * 临时 HOME 和临时 CLI 配置目录下，跑之前、跑完各拍一次，逐个文件比大小、修改时间和内容哈希。
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { IsolatedEnvironment } from './isolated-environment.ts';

/** 快照里的一项。 */
export interface LocationState {
  readonly path: string;
  readonly kind: 'missing' | 'file' | 'directory';
  readonly detail: string;
}

function globalLocations(environment: IsolatedEnvironment): string[] {
  const { home, claudeConfigDirectory, codexHome } = environment;
  return [
    join(home, '.paseo'),
    join(home, '.claude/settings.json'),
    join(home, '.claude/skills'),
    join(home, '.agents/skills'),
    join(home, '.gemini/config/skills'),
    join(home, '.codex/skills'),
    join(home, '.codex/hooks.json'),
    join(home, '.codex/config.toml'),
    join(claudeConfigDirectory, 'settings.json'),
    join(claudeConfigDirectory, 'skills'),
    // codex 自己会往 $CODEX_HOME/skills/.system 装它的系统技能，那是 CLI 的行为，不算；引擎同步技能只写
    // HOME 下那几个目录（引擎源码 orchestration-skills/internal/paths.ts）
    join(codexHome, 'hooks.json'),
  ];
}

async function describeLocation(path: string): Promise<LocationState[]> {
  const info = await stat(path).catch((error: unknown) => {
    const isMissing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
    if (isMissing) {
      return undefined;
    }
    throw error;
  });
  if (info === undefined) {
    return [{ path, kind: 'missing', detail: '' }];
  }
  if (info.isFile()) {
    const hash = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
    return [{ path, kind: 'file', detail: `${info.size} ${info.mtimeMs} ${hash}` }];
  }
  const entries = (await readdir(path)).toSorted();
  const children = await Promise.all(entries.map((entry) => describeLocation(join(path, entry))));
  return [{ path, kind: 'directory', detail: entries.join(',') }, ...children.flat()];
}

/** 拍一张快照，路径写成相对临时根目录的。 */
export async function snapshotGlobalLocations(
  environment: IsolatedEnvironment,
): Promise<LocationState[]> {
  const states = await Promise.all(globalLocations(environment).map(describeLocation));
  return states.flat().map((state) => ({ ...state, path: relative(environment.root, state.path) }));
}
