import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundledPluginsSchema, readPluginManifest } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';

// 仓库里插件、示例插件的清单（页面的加载器读前端半的，host 读后台半的，需求 0106、0107），和出厂清单；
// 全部插件的清单以后由插件合规检查接手

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN_ROOTS = ['plugins', join('tests', 'fixtures', 'plugins')];

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function hasHalf(directory: string, half: 'client' | 'host'): Promise<boolean> {
  try {
    await access(join(REPO_ROOT, directory, 'src', half, 'index.ts'));
    return true;
  } catch {
    // 没有这一半
    return false;
  }
}

async function pluginDirectories(): Promise<string[]> {
  const listed = await Promise.all(
    PLUGIN_ROOTS.map(async (root) => {
      const entries = await readdir(join(REPO_ROOT, root), { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name));
    }),
  );
  return listed.flat();
}

function nameOf(pluginId: string): string {
  return pluginId.slice(pluginId.indexOf('.') + 1);
}

// 一份清单的问题：读不出、有诊断、id 跟目录对不上、版本不是起点
function problemsOf(directory: string, raw: unknown): string[] {
  const reading = readPluginManifest(raw);
  if (!reading.ok || reading.diagnostics.length > 0) {
    return [`${directory}：${JSON.stringify(reading.diagnostics)}`];
  }
  const { id, version } = reading.manifest;
  const problems: string[] = [];
  if (!directory.endsWith(nameOf(id))) {
    problems.push(`${directory}：id ${id} 的名字段跟目录名对不上`);
  }
  if (version !== '0.0.0') {
    problems.push(`${directory}：版本是 ${version}，还没发过版应该是 0.0.0`);
  }
  return problems;
}

describe('仓库里的插件清单（需求 0106）', () => {
  test('有前端半或后台半的插件都有 plugin.json：能装、没有诊断，id 的名字段就是目录名，版本从 0.0.0 起', async () => {
    const problems: string[] = [];
    for (const directory of await pluginDirectories()) {
      const hasCode = (await hasHalf(directory, 'client')) || (await hasHalf(directory, 'host'));
      if (hasCode) {
        const raw = await readJson(join(REPO_ROOT, directory, 'plugin.json'));
        problems.push(...problemsOf(directory, raw));
      }
    }
    expect(problems).toEqual([]);
  });

  test('出厂清单读得出来，列的都是仓库里的插件', async () => {
    const bundled = bundledPluginsSchema.parse(
      await readJson(join(REPO_ROOT, 'plugins', 'bundled.json')),
    );
    const directories = await pluginDirectories();
    const missing = bundled.plugins
      .map((plugin) => join('plugins', nameOf(plugin.id)))
      .filter((directory) => !directories.includes(directory));
    expect(missing).toEqual([]);
  });
});
