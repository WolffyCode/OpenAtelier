import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_API_LEVEL } from '@openatelier/sdk';
import { describe, expect, onTestFinished, test } from 'vitest';
import { check, resolveConfig } from 'prettier';
import { scanPlugins } from './lib/plugin-repository.ts';
import { createPlugin } from './new-plugin.ts';

const CLI = fileURLToPath(new URL('./new-plugin.ts', import.meta.url));

function workspace(): string {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-scaffold-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
  writeFileSync(
    join(root, '.prettierrc.json'),
    readFileSync(new URL('../.prettierrc.json', import.meta.url)),
  );
  mkdirSync(join(root, 'plugins'));
  mkdirSync(join(root, 'packages/ui'), { recursive: true });
  writeFileSync(join(root, 'plugins/bundled.json'), '{"formatVersion":1,"plugins":[]}');
  writeFileSync(
    join(root, 'packages/ui/package.json'),
    JSON.stringify({
      exports: { '.': './src/index.ts', './theme.css': './src/theme.css' },
      dependencies: { react: '^19.3.1', 'react-dom': '^19.3.1' },
      devDependencies: { '@types/react': '^19.3.3', '@types/react-dom': '^19.3.0' },
    }),
  );
  return root;
}

describe('插件脚手架', () => {
  test('真实命令生成完整骨架、当前接口和可选需求文档，合规检查无问题', () => {
    const root = workspace();
    const output = execFileSync(
      process.execPath,
      [CLI, 'sample', '--author', 'alice', '--spec', '0199'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(output).toContain('pnpm install');
    const manifest = JSON.parse(readFileSync(join(root, 'plugins/sample/plugin.json'), 'utf8'));
    expect(manifest).toMatchObject({
      id: 'alice.sample',
      version: '0.0.0',
      engines: { api: PLUGIN_API_LEVEL },
      contributes: { components: [{ type: 'alice.sample/sample' }] },
    });
    expect(
      readFileSync(join(root, 'plugins/sample/src/client/models/card.test.ts'), 'utf8'),
    ).toContain("model.dispatch('increment'");
    expect(existsSync(join(root, 'docs/specs/0199-sample.md'))).toBe(true);
    expect(readFileSync(join(root, 'plugins/sample/e2e/README.md'), 'utf8')).toContain('.spec.ts');
    const files = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)));
    expect(scanPlugins(root, files)).toEqual([]);
    expect(existsSync(join(root, 'pnpm-lock.yaml'))).toBe(false);
  });
  test('不传编号就不建需求；不覆盖已有目录', async () => {
    const root = workspace();
    await createPlugin(root, { name: 'sample', author: 'alice' });
    expect(existsSync(join(root, 'docs'))).toBe(false);
    await expect(createPlugin(root, { name: 'sample', author: 'alice' })).rejects.toThrow(
      '已经存在',
    );
  });
  test.each([
    { name: '../escape', author: 'alice' },
    { name: 'sample', author: '' },
    { name: 'Sample', author: 'alice' },
    { name: 'sample', author: 'alice', spec: '../x' },
  ])('拒绝非法参数 %j', async (options) => {
    await expect(createPlugin(workspace(), options)).rejects.toThrow(/名字和作者|四位需求编号/);
  });
  test('需求编号冲突时不留下半个插件', async () => {
    const root = workspace();
    mkdirSync(join(root, 'docs/specs'), { recursive: true });
    writeFileSync(join(root, 'docs/specs/0199-other.md'), '已有需求');
    await expect(
      createPlugin(root, { name: 'sample', author: 'alice', spec: '0199' }),
    ).rejects.toThrow('需求编号已经存在');
    expect(existsSync(join(root, 'plugins/sample'))).toBe(false);
  });
  test('官方作者只提示登记出厂清单，不改它', () => {
    const root = workspace();
    const bundled = readFileSync(join(root, 'plugins/bundled.json'), 'utf8');
    const output = execFileSync(process.execPath, [CLI, 'sample', '--author', 'openatelier'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(output).toContain('出厂插件要在 plugins/bundled.json 加一项');
    expect(readFileSync(join(root, 'plugins/bundled.json'), 'utf8')).toBe(bundled);
    const result = spawnSync(process.execPath, [CLI, 'other'], { cwd: root, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--author');
  });
});

test('全部生成文件遵守工作区格式配置，包括 JSON 清单', async () => {
  const root = workspace();
  writeFileSync(
    join(root, '.prettierrc.json'),
    JSON.stringify({ singleQuote: false, printWidth: 80, tabWidth: 4 }),
  );
  const files = await createPlugin(root, { name: 'sample', author: 'alice', spec: '0199' });
  for (const path of files) {
    const absolute = join(root, path);
    const content = readFileSync(absolute, 'utf8');
    const isFormatted = await check(content, {
      ...(await resolveConfig(absolute)),
      filepath: absolute,
    });
    expect({ path, isFormatted }).toEqual({ path, isFormatted: true });
  }
});

test('核心保留身份不能生成，数字开头沿用 SDK 的命名规则', async () => {
  const root = workspace();
  await expect(createPlugin(root, { name: 'core', author: 'openatelier' })).rejects.toThrow(
    '核心保留',
  );
  await createPlugin(root, { name: '3d', author: 'alice' });
  expect(existsSync(join(root, 'plugins/3d/plugin.json'))).toBe(true);
});
