import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_API_LEVEL } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { checkPlugins } from './check-plugins.ts';
import { createPlugin } from './new-plugin.ts';

const CLI = fileURLToPath(new URL('./new-plugin.ts', import.meta.url));

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'openatelier-scaffold-'));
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
    expect(existsSync(join(root, 'plugins/sample/e2e'))).toBe(true);
    expect(checkPlugins(root)).toEqual([]);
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
