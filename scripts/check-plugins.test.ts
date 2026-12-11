import { chmodSync, mkdtempDisposableSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, onTestFinished, test } from 'vitest';
import { baseListOf, pendingListProblems, pendingPathsIn } from './check-plugins.ts';
import { scanPlugins } from './lib/plugin-repository.ts';

/** 这些测试自己的待改造名单：一个冻结的插件目录、一个依赖它的用例。 */
const PENDING = ['plugins/frozen', 'tests/e2e/frozen.spec.ts'];
const BASE = { commit: '1a2b3c4d5e6f', from: 'alpha', pendingPaths: PENDING };

function secondFormat(id: string, extra: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({ formatVersion: 2, id, name: '演示', categories: ['dev'], ...extra });
}

function firstFormat(id: string): string {
  return JSON.stringify({
    formatVersion: 1,
    id,
    version: '0.0.0',
    name: '旧的',
    engines: { api: 1 },
  });
}

function fixture(files: Readonly<Record<string, string>> = {}) {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-compliance-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
  const contents = {
    'plugins/sample/plugin.json': secondFormat('alice.sample'),
    'plugins/sample/package.json': JSON.stringify({ name: '@openatelier/plugin-sample' }),
    'plugins/sample/src/client/index.ts':
      'export function apply(ctx) { ctx.components.register(card); }',
    ...files,
  };
  for (const [path, content] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return [root, Object.keys(contents), PENDING] as const;
}

function rulesOf(files: Readonly<Record<string, string>>) {
  return scanPlugins(...fixture(files)).map((problem) => problem.rule);
}

describe.each(['plugins', 'tests/fixtures/plugins'])('插件目录识别：%s', (parent) => {
  test.each(['.DS_Store', 'tsconfig.tsbuildinfo', 'build.log', '.env.local'])(
    '只有依赖和被忽略的 %s 时不算插件',
    (artifact) => {
      const [root, files] = fixture();
      const directory = join(root, parent, 'leftover');
      mkdirSync(join(directory, 'node_modules'), { recursive: true });
      writeFileSync(join(directory, artifact), '');
      expect(scanPlugins(root, files, PENDING)).toEqual([]);
    },
  );
  test.each(['dist', '.cache', '.turbo', 'src'])('没有仓库文件的 %s 目录不算插件', (entry) => {
    const [root, files] = fixture();
    // Git 不记录空目录，所以空 src 也不能作为插件存在的依据。
    mkdirSync(join(root, parent, 'leftover', entry), { recursive: true });
    expect(scanPlugins(root, files, PENDING)).toEqual([]);
  });
  test('文件表里没有的路径不算仓库文件，即使磁盘上有软链', () => {
    // node_modules/ 的忽略规则不匹配软链；真实 Git 会列出它，此例只验证注入文件表的语义。
    const [root, files] = fixture();
    const directory = join(root, parent, 'leftover');
    mkdirSync(directory, { recursive: true });
    symlinkSync(join(root, 'plugins/sample'), join(directory, 'node_modules'), 'dir');
    expect(scanPlugins(root, files, PENDING)).toEqual([]);
  });
  test.each([false, true])('读不了的目录按仓库文件清单判断，是否有文件：%s', (hasFiles) => {
    const [root, files] = fixture();
    const directory = `${parent}/unreadable`;
    mkdirSync(join(root, directory), { recursive: true });
    chmodSync(join(root, directory), 0);
    try {
      const listed = hasFiles ? [...files, `${directory}/README.md`] : files;
      const problems = scanPlugins(root, listed, PENDING);
      expect(problems.map(({ rule }) => rule)).toEqual(hasFiles ? ['first-format'] : []);
    } finally {
      chmodSync(join(root, directory), 0o700);
    }
  });
  test.each(['src/index.ts', 'package.json', 'README.md', '.DS_Store'])(
    '存在仓库文件 %s 时即使有依赖残留也报没有第 2 版清单',
    (entry) => {
      const directory = `${parent}/unfinished`;
      const [root, files] = fixture({ [`${directory}/${entry}`]: '{}' });
      mkdirSync(join(root, directory, 'node_modules'));
      expect(scanPlugins(root, files, PENDING)).toContainEqual(
        expect.objectContaining({ rule: 'first-format', path: `${directory}/plugin.json` }),
      );
    },
  );
  test('相邻目录的仓库文件不能让残留目录被当成插件', () => {
    const [root, files] = fixture({ [`${parent}/leftover-next/README.md`]: '' });
    mkdirSync(join(root, parent, 'leftover'), { recursive: true });
    expect(scanPlugins(root, files, PENDING).map(({ path }) => path)).toEqual([
      `${parent}/leftover-next/plugin.json`,
    ]);
  });
  test('清单读不出来当成不是第 2 版', () => {
    expect(rulesOf({ [`${parent}/broken/plugin.json`]: '{' })).toEqual(['first-format']);
  });
});

describe('待改造插件的名单（需求 0242）', () => {
  test('名单里的第 1 版插件不核；名单外的第 1 版报 first-format，写明照第 2 版写', () => {
    const problems = scanPlugins(
      ...fixture({
        'plugins/frozen/plugin.json': firstFormat('alice.frozen'),
        'plugins/frozen/src/client/store.ts': "localStorage.getItem('key');",
        'tests/fixtures/plugins/stale/plugin.json': firstFormat('alice.stale'),
        'tests/fixtures/plugins/stale/package.json': '{}',
      }),
    );
    expect(problems).toEqual([
      expect.objectContaining({
        rule: 'first-format',
        path: 'tests/fixtures/plugins/stale/plugin.json',
        message: expect.stringContaining('formatVersion: 2'),
      }),
    ]);
  });

  test('名单里的插件照样记 id：公共层不许认识它', () => {
    expect(
      rulesOf({
        'plugins/frozen/plugin.json': firstFormat('alice.frozen'),
        'packages/workbench/src/shell.ts': "const type = 'alice.frozen/card';",
      }),
    ).toEqual(['public-plugin']);
  });

  test('基准上没有名单：长期分支上都没有是引入名单的这一次（不拿名单比）；某条长期分支上有了是基准取错了', () => {
    const lookup = {
      baseSource: undefined,
      longLivedRefs: ['alpha', 'next/plugin-skeleton', 'origin/next/plugin-skeleton'],
    };
    expect(baseListOf({ ...lookup, hasList: () => false })).toEqual({
      ok: true,
      pendingPaths: undefined,
    });
    expect(
      baseListOf({ ...lookup, hasList: (ref) => ref.endsWith('next/plugin-skeleton') }),
    ).toEqual({ ok: false, refWithList: 'next/plugin-skeleton' });
    expect(
      baseListOf({ ...lookup, baseSource: "['plugins/frozen']", hasList: () => true }),
    ).toEqual({ ok: true, pendingPaths: ['plugins/frozen'] });
  });

  test('名单文件里写的路径都读得出来（比较基准那一版只能读源码）', () => {
    const source = [
      "export const PENDING_PLUGINS = [\n  'plugins/agent-tree',\n];",
      "// 说明里的 'x' 不算",
      "export const PENDING_TESTS = ['tests/chain', 'tests/e2e/a b.spec.ts'];",
    ].join('\n');
    expect(pendingPathsIn(source)).toEqual([
      'plugins/agent-tree',
      'tests/chain',
      'tests/e2e/a b.spec.ts',
    ]);
  });

  test('只减不加：比基准多出来的报错；少了的不报', () => {
    const problems = pendingListProblems({
      pendingPaths: ['plugins/frozen', 'tests/e2e/new.spec.ts'],
      base: { ...BASE, pendingPaths: ['plugins/frozen', 'plugins/done'] },
      changes: [],
      exists: () => true,
    });
    expect(problems).toEqual([
      '待改造名单只减不加：新加了 tests/e2e/new.spec.ts（比较基准 1a2b3c4d，取自 alpha）',
    ]);
  });

  test('引入名单的这一次（基准上没有名单）：只核路径都在，名单里的文件这次可以新写、改', () => {
    const problems = pendingListProblems({
      pendingPaths: PENDING,
      base: { ...BASE, pendingPaths: undefined },
      changes: [{ path: 'tests/e2e/frozen.spec.ts', isDeleted: false }],
      exists: (path) => path !== 'plugins/frozen',
    });
    expect(problems).toEqual([expect.stringContaining('plugins/frozen 不存在')]);
  });

  test('名单写的路径不存在报错', () => {
    const problems = pendingListProblems({
      pendingPaths: PENDING,
      base: BASE,
      changes: [],
      exists: (path) => path !== 'tests/e2e/frozen.spec.ts',
    });
    expect(problems).toEqual([expect.stringContaining('tests/e2e/frozen.spec.ts 不存在')]);
  });

  test('名单里的路径有改动报错，删掉的不算；从名单删掉以后改它不算', () => {
    const problems = pendingListProblems({
      pendingPaths: PENDING,
      base: BASE,
      changes: [
        { path: 'plugins/frozen/src/client/index.ts', isDeleted: false },
        { path: 'plugins/frozen/README.md', isDeleted: true },
        { path: 'tests/e2e/frozen.spec.ts', isDeleted: false },
        { path: 'plugins/frozen-next/plugin.json', isDeleted: false },
      ],
      exists: () => true,
    });
    expect(problems).toEqual([
      expect.stringContaining('plugins/frozen/src/client/index.ts 在待改造名单里'),
      expect.stringContaining('tests/e2e/frozen.spec.ts 在待改造名单里'),
    ]);
    const afterRework = pendingListProblems({
      pendingPaths: ['tests/e2e/frozen.spec.ts'],
      base: BASE,
      changes: [{ path: 'plugins/frozen/src/client/index.ts', isDeleted: false }],
      exists: () => true,
    });
    expect(afterRework).toEqual([]);
  });
});

describe('插件源码的规矩', () => {
  test('合法的最小插件没有问题', () => {
    expect(scanPlugins(...fixture())).toEqual([]);
  });
  test.each(['localStorage', 'sessionStorage', 'indexedDB'])('阻止 %s，忽略注释和文案', (name) => {
    expect(rulesOf({ 'plugins/sample/src/client/store.ts': `${name}.getItem('key');` })).toContain(
      'storage',
    );
    expect(
      rulesOf({ 'plugins/sample/src/client/text.ts': `// ${name}\nconst label = '${name}';` }),
    ).not.toContain('storage');
  });
  test('剪贴板、平台信息、入口全局都报到真实的使用行', () => {
    const problems = scanPlugins(
      ...fixture({
        'plugins/sample/src/client/platform.ts':
          '\nnavigator.clipboard.writeText(text);\nnavigator.platform;\nglobalThis.openatelierDesktop;',
      }),
    );
    expect(problems.filter((problem) => problem.rule === 'clipboard')[0]?.line).toBe(2);
    expect(problems.map((problem) => problem.rule)).toEqual(
      expect.arrayContaining(['clipboard', 'platform', 'entry-global']),
    );
  });
  test('方括号访问剪贴板和全局也被拦下', () => {
    expect(
      rulesOf({
        'plugins/sample/src/client/access.ts': `navigator['clipboard'].writeText('x'); globalThis['openatelierDesktop'];`,
      }),
    ).toEqual(expect.arrayContaining(['clipboard', 'entry-global']));
  });
  test('公共层检查实际插件 id 和包导入，不扫测试、注释和核心 id', () => {
    expect(
      rulesOf({
        'packages/workbench/src/shell.ts': `const type = 'alice.sample/card'; import '@openatelier/plugin-sample';`,
      }),
    ).toContain('public-plugin');
    expect(
      rulesOf({
        'packages/workbench/src/shell.ts': `// alice.sample\nconst core = 'openatelier.core/canvas'; const prefix = 'openatelier.';`,
        'apps/web/src/testing/entry.ts': `import '@openatelier/plugin-sample';`,
      }),
    ).not.toContain('public-plugin');
  });
});

describe('第 2 版的源清单（需求 0243）', () => {
  test('合 sourceManifestSchema、带 package.json 的过；openatelier. 开头的也一样', () => {
    expect(
      rulesOf({
        'plugins/demo/plugin.json': secondFormat('openatelier.demo', { kind: 'system' }),
        'plugins/demo/package.json': JSON.stringify({ name: '@openatelier/plugin-demo' }),
      }),
    ).toEqual([]);
  });

  test('不合 schema 的报 manifest，说清是哪个字段', () => {
    const problems = scanPlugins(
      ...fixture({
        'plugins/demo/plugin.json': secondFormat('openatelier.demo', { categories: ['nope'] }),
        'plugins/demo/package.json': JSON.stringify({ name: '@openatelier/plugin-demo' }),
      }),
    );
    expect(problems.map((problem) => problem.rule)).toEqual(['manifest']);
    expect(problems[0]?.message).toContain('categories');
  });

  test('目录名不是 id 的名字段、id 重了、少了 package.json、包里写了版本，都报', () => {
    expect(
      rulesOf({
        'plugins/other/plugin.json': secondFormat('openatelier.demo'),
        'plugins/twin/plugin.json': secondFormat('alice.sample'),
        'plugins/twin/package.json': JSON.stringify({ name: 'twin', version: '1.0.0' }),
      }).toSorted(),
    ).toEqual(['directory-id', 'directory-id', 'duplicate-id', 'package', 'package-version']);
  });

  test('包声明带 scripts（哪怕是空的）报 package-scripts：跟打包用同一条规则（需求 0247）', () => {
    expect(
      rulesOf({
        'plugins/demo/plugin.json': secondFormat('openatelier.demo'),
        'plugins/demo/package.json': JSON.stringify({ name: 'demo', scripts: {} }),
      }),
    ).toEqual(['package-scripts']);
  });
});
