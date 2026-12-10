import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { TestSelection } from './affected.ts';
import { afterMergeGatesFor, staticGatesFor, testGatesFor, type GateMode } from './gate-plan.ts';

const FULL: TestSelection = { isFull: true, reason: '改到 packages/sdk/src/index.ts' };
const AGENTS_ONLY: TestSelection = {
  isFull: false,
  unitDirs: ['apps/web', 'plugins/agent-tree'],
  e2eTargets: ['tests/e2e/conversation-tree/', 'tests/e2e/web-entry.spec.ts'],
  lintTargets: ['apps/web', 'plugins/agent-tree'],
  formatFiles: ['plugins/agent-tree/src/a.ts'],
};
const DOCS_ONLY: TestSelection = {
  isFull: false,
  unitDirs: [],
  e2eTargets: [],
  lintTargets: [],
  formatFiles: ['docs/a.md'],
};
const MERGE: GateMode = { kind: 'merge', hasEngineChanges: false };
const QUICK: GateMode = { kind: 'quick', hasEngineChanges: false };

function commandsOf(gates: readonly { readonly command: readonly string[] }[]): string[] {
  return gates.map((gate) => gate.command.join(' '));
}

describe('静态检查', () => {
  test('全量：13 项照旧（需求 0223 加了 CSS 模块类名）', () => {
    expect(commandsOf(staticGatesFor(FULL)).slice(0, 2)).toEqual([
      'run --silent format:check',
      'run --silent lint',
    ]);
    expect(staticGatesFor(FULL)).toHaveLength(13);
  });

  test('挑着跑：格式只查改到的文件，lint 只查挑出的目录，其余 11 项照旧', () => {
    const gates = staticGatesFor(AGENTS_ONLY);
    expect(commandsOf(gates).slice(0, 2)).toEqual([
      'exec prettier --check --ignore-unknown plugins/agent-tree/src/a.ts',
      'run --silent lint apps/web plugins/agent-tree',
    ]);
    expect(gates).toHaveLength(13);
  });

  test('插件合规、CSS 模块类名始终全仓库运行', () => {
    for (const selection of [FULL, AGENTS_ONLY, DOCS_ONLY]) {
      expect(commandsOf(staticGatesFor(selection))).toContain('run --silent check:plugins');
      expect(commandsOf(staticGatesFor(selection))).toContain('run --silent check:css-modules');
    }
  });

  test('只改了文档：lint 没东西可查，不跑这一项', () => {
    expect(staticGatesFor(DOCS_ONLY).map((gate) => gate.name)).not.toContain('lint');
  });
});

describe('测试', () => {
  test('合并门槛全量：单测和覆盖率、Chromium 端到端；碰到引擎再加引擎那一套', () => {
    expect(commandsOf(testGatesFor(MERGE, FULL))).toEqual([
      'run --silent test:coverage',
      'run --silent test:e2e:chromium',
    ]);
    expect(
      testGatesFor({ kind: 'merge', hasEngineChanges: true }, FULL).map((gate) => gate.name),
    ).toContain('引擎契约和主链路验收');
  });

  test('合并门槛挑着跑：单测按包过滤、不带覆盖率，端到端只跑挑出的用例', () => {
    expect(commandsOf(testGatesFor(MERGE, AGENTS_ONLY))).toEqual([
      'run --silent test:unit --passWithNoTests apps/web/ plugins/agent-tree/',
      'run --silent test:e2e:chromium tests/e2e/conversation-tree/ tests/e2e/web-entry.spec.ts',
    ]);
  });

  test('端到端挑出来是「全部」：整套跑', () => {
    const selection: TestSelection = { ...AGENTS_ONLY, e2eTargets: 'all' };
    expect(commandsOf(testGatesFor(MERGE, selection))[1]).toBe('run --silent test:e2e:chromium');
  });

  test('只改了文档：不跑单测和端到端；碰到引擎那一套照旧', () => {
    expect(testGatesFor(MERGE, DOCS_ONLY)).toEqual([]);
    expect(
      testGatesFor({ kind: 'merge', hasEngineChanges: true }, DOCS_ONLY).map((gate) => gate.name),
    ).toEqual(['引擎契约和主链路验收']);
  });

  test('快检：只有单测，全量时也不带覆盖率', () => {
    expect(commandsOf(testGatesFor(QUICK, FULL))).toEqual(['run --silent test:unit']);
    expect(commandsOf(testGatesFor(QUICK, AGENTS_ONLY))).toEqual([
      'run --silent test:unit --passWithNoTests apps/web/ plugins/agent-tree/',
    ]);
  });

  test('只跑静态检查：没有测试', () => {
    expect(testGatesFor({ kind: 'static', hasEngineChanges: true }, FULL)).toEqual([]);
  });

  test('check:all：全部，含引擎那一套和合并后检查那几项', () => {
    const names = testGatesFor({ kind: 'all', hasEngineChanges: false }, FULL).map(
      (gate) => gate.name,
    );
    expect(names).toEqual([
      '单测和覆盖率',
      'Chromium 端到端',
      '引擎契约和主链路验收',
      'WebKit 单测',
      'WebKit 端到端',
      'Mac 客户端',
    ]);
  });
});

describe('合并后检查', () => {
  test('门槛是全量跑的：只跑 WebKit 和 Mac 客户端', () => {
    expect(afterMergeGatesFor({ isGateFull: true }).map((gate) => gate.name)).toEqual([
      'WebKit 单测',
      'WebKit 端到端',
      'Mac 客户端',
    ]);
  });

  test('门槛是挑着跑的、或者找不到凭据：补跑全量的格式、lint、单测和覆盖率、Chromium 端到端', () => {
    expect(afterMergeGatesFor({ isGateFull: false }).map((gate) => gate.name)).toEqual([
      'WebKit 单测',
      'WebKit 端到端',
      'Mac 客户端',
      '格式',
      'lint',
      '单测和覆盖率',
      'Chromium 端到端',
    ]);
  });
});

test('挑出来的用例接在端到端脚本后面：脚本里的 --project 要写成 --project=…，不然 playwright 把后面的路径都当成项目名', () => {
  const manifest: { scripts: Record<string, string> } = JSON.parse(
    readFileSync('package.json', 'utf8'),
  );
  expect(manifest.scripts['test:e2e:chromium']).toMatch(/--project=chromium$/);
});
