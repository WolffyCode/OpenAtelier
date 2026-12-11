import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isPluginId, SOURCE_MANIFEST_FORMAT } from '@openatelier/sdk';
import { format, resolveConfig } from 'prettier';

const TEMPLATE_ROOT = fileURLToPath(new URL('./templates/plugin/', import.meta.url));
const SPEC_NUMBER = /^\d{4}$/;
const JSON_INDENT = 2;
/** 新卡的默认大小，跟模板里 apply 登记的一样（`src/client/index.ts.tpl`）。 */
const CARD_SIZE = 8;

interface PluginOptions {
  readonly name: string;
  readonly author: string;
  readonly spec?: string;
}

function validateOptions(root: string, options: PluginOptions): void {
  if (!isPluginId(`${options.author}.${options.name}`)) {
    throw new Error('名字和作者必须符合 SDK 插件 id 规则；必须显式给 --author');
  }
  if (`${options.author}.${options.name}` === 'openatelier.core') {
    throw new Error('openatelier.core 是核心保留身份，不能创建插件');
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
    // 第 2 版源清单（需求 0242）：版本号、接口级别由打包算，不写；卡片种类跟模板 apply 里登记的同一份
    'plugin.json': jsonText({
      formatVersion: SOURCE_MANIFEST_FORMAT,
      id: pluginId,
      name: { 'zh-CN': options.name, en: options.name },
      categories: ['cards'],
      contributes: {
        components: [{ type: `${pluginId}/${options.name}` }],
        cardTypes: [
          {
            id: `${pluginId}/${options.name}`,
            title: { 'zh-CN': options.name, en: options.name },
            icon: 'square',
            color: 'blue',
            defaultSize: { w: CARD_SIZE, h: CARD_SIZE },
            component: `${pluginId}/${options.name}`,
          },
        ],
      },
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
  };
}

function templateFiles(options: PluginOptions): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(TEMPLATE_ROOT, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const absolute = join(entry.parentPath, entry.name);
    const path = relative(TEMPLATE_ROOT, absolute).replace(/\.tpl$/, '');
    const content = readFileSync(absolute, 'utf8')
      .replaceAll('__PLUGIN_ID__', `${options.author}.${options.name}`)
      .replaceAll('__PLUGIN_NAME__', options.name)
      .replaceAll(
        '__SPEC_LINK__',
        options.spec === undefined
          ? ''
          : `需求见 [${options.spec}](../../docs/specs/${options.spec}-${options.name}.md)。`,
      );
    files[path] = content;
  }
  return files;
}

function specTemplate(options: PluginOptions): string {
  return readFileSync(new URL('./templates/plugin-spec.md.tpl', import.meta.url), 'utf8')
    .replaceAll('__SPEC_NUMBER__', options.spec ?? '')
    .replaceAll('__PLUGIN_NAME__', options.name);
}

/** 只生成新目录；所有目标先检查，失败不会覆盖已有插件和需求。安装依赖由维护者随后执行。 */
export async function createPlugin(
  root: string,
  options: PluginOptions,
): Promise<readonly string[]> {
  validateOptions(root, options);
  const directory = `plugins/${options.name}`;
  const content = { ...pluginMetadata(options, root), ...templateFiles(options) };
  const files = new Map(
    Object.entries(content).map(([path, text]) => [`${directory}/${path}`, text]),
  );
  if (options.spec !== undefined) {
    files.set(`docs/specs/${options.spec}-${options.name}.md`, specTemplate(options));
  }
  const formatted = new Map<string, string>();
  for (const [path, text] of files) {
    const filepath = join(root, path);
    const config = await resolveConfig(filepath);
    formatted.set(path, await format(text, { ...config, filepath }));
  }
  mkdirSync(join(root, directory));
  for (const [path, text] of formatted) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, { flag: 'wx' });
  }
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
  } catch (error) {
    console.error(String(error));
    process.exitCode = 1;
  }
}
