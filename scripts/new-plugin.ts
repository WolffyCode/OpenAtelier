import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isPluginId, PLUGIN_API_LEVEL, PLUGIN_MANIFEST_FORMAT } from '@openatelier/sdk';
import { format } from 'prettier';

const TEMPLATE_ROOT = fileURLToPath(new URL('./templates/plugin/', import.meta.url));
const PART_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SPEC_NUMBER = /^\d{4}$/;
const JSON_INDENT = 2;

interface PluginOptions {
  readonly name: string;
  readonly author: string;
  readonly spec?: string;
}

function validateOptions(root: string, options: PluginOptions): void {
  if (
    !PART_NAME.test(options.name) ||
    !PART_NAME.test(options.author) ||
    !isPluginId(`${options.author}.${options.name}`)
  ) {
    throw new Error('名字和作者必须是小写字母、数字、短横线，字母开头；必须显式给 --author');
  }
  if (options.spec !== undefined && !SPEC_NUMBER.test(options.spec)) {
    throw new Error('--spec 必须是四位需求编号');
  }
  if (existsSync(join(root, 'plugins', options.name))) {
    throw new Error('插件目录已经存在，不覆盖');
  }
  if (options.spec !== undefined && existsSync(join(root, 'docs/specs'))) {
    const taken = readdirSync(join(root, 'docs/specs')).some((name) =>
      name.startsWith(`${options.spec}-`),
    );
    if (taken) {
      throw new Error('需求编号已经存在，不覆盖');
    }
  }
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, JSON_INDENT)}\n`;
}

function pluginMetadata(options: PluginOptions, root: string): Record<string, string> {
  const pluginId = `${options.author}.${options.name}`;
  const readPackage = (
    name: string,
  ): { dependencies: Record<string, string>; devDependencies?: Record<string, string> } =>
    JSON.parse(readFileSync(join(root, `packages/${name}/package.json`), 'utf8'));
  const ui = readPackage('ui');
  return {
    'plugin.json': jsonText({
      $schema: '../../packages/sdk/plugin.schema.json',
      formatVersion: PLUGIN_MANIFEST_FORMAT,
      id: pluginId,
      version: '0.0.0',
      name: { 'zh-CN': options.name, en: options.name },
      engines: { api: PLUGIN_API_LEVEL },
      contributes: { components: [{ type: `${pluginId}/${options.name}` }] },
      categories: ['cards'],
      license: 'Apache-2.0',
    }),
    'package.json': jsonText({
      name: `@openatelier/plugin-${options.name}`,
      private: true,
      type: 'module',
      exports: { '.': './src/client/index.ts', './plugin.json': './plugin.json' },
      dependencies: {
        '@openatelier/sdk': 'workspace:*',
        '@openatelier/ui': 'workspace:*',
        react: ui.dependencies['react'],
      },
      devDependencies: {
        '@openatelier/testkit': 'workspace:*',
        '@types/react': ui.devDependencies?.['@types/react'],
        '@types/react-dom': ui.devDependencies?.['@types/react-dom'],
        'react-dom': ui.dependencies['react-dom'],
      },
    }),
    'README.md': `# ${options.name}\n\n最小计数卡片。状态和命令在模型里，视图只负责显示。\n\n规范见 [插件规范](../../docs/plugins.md)。${options.spec === undefined ? '' : `需求见 [${options.spec}](../../docs/specs/${options.spec}-${options.name}.md)。`}\n`,
  };
}

async function templateFiles(options: PluginOptions): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(TEMPLATE_ROOT, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const absolute = join(entry.parentPath, entry.name);
    const path = relative(TEMPLATE_ROOT, absolute).replace(/\.tpl$/, '');
    const content = readFileSync(absolute, 'utf8')
      .replaceAll('__PLUGIN_ID__', `${options.author}.${options.name}`)
      .replaceAll('__PLUGIN_NAME__', options.name);
    files[path] = await format(content, { filepath: path, singleQuote: true, printWidth: 100 });
  }
  return files;
}

function specTemplate(options: PluginOptions): string {
  return `# ${options.spec} ${options.name}\n\n> **状态：** 待确认\n> **分支：** \`feat/plugin-${options.name}\`\n\n## 背景\n\n填写要解决的问题。\n\n## 用户场景\n\n1. 填写用户操作和预期结果。\n\n## 验收标准\n\n- [ ] 填写可验证的结果，确认后再实现。\n\n## 验收记录\n\n| 验收标准 | 怎么验的 |\n| --- | --- |\n| 待填写 | 待验收 |\n`;
}

/** 只生成新目录；所有目标先检查，失败不会覆盖已有插件和需求。安装依赖由维护者随后执行。 */
export async function createPlugin(
  root: string,
  options: PluginOptions,
): Promise<readonly string[]> {
  validateOptions(root, options);
  const directory = `plugins/${options.name}`;
  const content = { ...pluginMetadata(options, root), ...(await templateFiles(options)) };
  const files = new Map(
    Object.entries(content).map(([path, text]) => [`${directory}/${path}`, text]),
  );
  if (options.spec !== undefined) {
    files.set(
      `docs/specs/${options.spec}-${options.name}.md`,
      await format(specTemplate(options), { parser: 'markdown' }),
    );
  }
  mkdirSync(join(root, directory));
  for (const [path, text] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, { flag: 'wx' });
  }
  mkdirSync(join(root, directory, 'e2e'));
  return [...files.keys()];
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { author: { type: 'string' }, spec: { type: 'string' } },
  });
  try {
    if (positionals.length !== 1) {
      throw new Error('用法：pnpm new:plugin <名字> --author <作者> [--spec <编号>]');
    }
    const options = {
      name: positionals[0] ?? '',
      author: values.author ?? '',
      ...(values.spec === undefined ? {} : { spec: values.spec }),
    };
    const files = await createPlugin(resolve('.'), options);
    console.log(`已创建 ${files.length} 个文件。跑 pnpm install 更新锁文件，跟骨架一起提交。`);
    if (options.author === 'openatelier') {
      console.log('出厂插件要在 plugins/bundled.json 加一项，走主对话的小需求。');
    }
  } catch (error) {
    console.error(String(error));
    process.exitCode = 1;
  }
}
