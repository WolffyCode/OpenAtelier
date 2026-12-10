/**
 * 钉住发布工作流 `.github/workflows/publish-beta.yml` 的结构（需求 0184）：真实的工作流只在 GitHub 上跑，本机跑不了，
 * 所以把触发条件、权限、环境、并发组、机密挂在哪、发布开关这些「改错了就出事」的地方按结构核一遍。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { PIPELINE_ENV, REPOSITORY_ROOT } from './pipeline-environment.ts';
import { PUBLISH_ENVIRONMENT, SIGNING_SECRETS } from './signing-keys.ts';

interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly if?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, string>>;
}

interface Job {
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly 'runs-on': string;
  readonly 'timeout-minutes'?: number;
  readonly environment?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly concurrency?: { readonly group: string; readonly 'cancel-in-progress': boolean };
  readonly env?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
}

interface Workflow {
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions: Readonly<Record<string, string>>;
  readonly env?: Readonly<Record<string, string>>;
  readonly concurrency?: unknown;
  readonly jobs: Readonly<Record<string, Job>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 只核最外层的形状；里面每一处由下面的测试逐条核，核不上测试就红。 */
function isWorkflow(value: unknown): value is Workflow {
  if (!isRecord(value) || !isRecord(value.on) || !isRecord(value.jobs)) {
    return false;
  }
  return Object.values(value.jobs).every(
    (current) => isRecord(current) && Array.isArray(current.steps),
  );
}

const parsed: unknown = parse(
  readFileSync(join(REPOSITORY_ROOT, '.github/workflows/publish-beta.yml'), 'utf8'),
);
if (!isWorkflow(parsed)) {
  throw new Error('publish-beta.yml 不是工作流的样子');
}
const workflow = parsed;

function job(name: string): Job {
  const found = workflow.jobs[name];
  if (found === undefined) {
    throw new Error(`工作流里没有 ${name} 这个 job`);
  }
  return found;
}

function checkoutOf(jobName: string): Step {
  const found = job(jobName).steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  if (found === undefined) {
    throw new Error(`${jobName} 没有 checkout`);
  }
  return found;
}

function stepNamed(jobName: string, name: string): Step {
  const found = job(jobName).steps.find((step) => step.name === name);
  if (found === undefined) {
    throw new Error(`${jobName} 里没有「${name}」这一步`);
  }
  return found;
}

const SECRET_REFERENCE = /secrets\.(?<name>[A-Za-z0-9_]+)/g;

/** 每一处用到机密的地方：在哪个 job 的哪一步（job 级的记成「job」）、用的是哪个机密。 */
function secretUses(): string[] {
  const uses: string[] = [];
  const collect = (where: string, value: unknown) => {
    for (const match of JSON.stringify(value ?? null).matchAll(SECRET_REFERENCE)) {
      uses.push(`${where}：${match.groups?.name ?? ''}`);
    }
  };
  collect('顶层', { env: workflow.env, on: workflow.on });
  for (const [jobName, current] of Object.entries(workflow.jobs)) {
    const { steps, ...jobLevel } = current;
    collect(`${jobName} job`, jobLevel);
    for (const step of steps) {
      collect(`${jobName}「${step.name ?? step.uses ?? ''}」`, step);
    }
  }
  return uses;
}

describe('触发', () => {
  test('推到 beta 时跑；也能手动跑，可选 dry-run', () => {
    expect(workflow.on).toEqual({
      push: { branches: ['beta'] },
      workflow_dispatch: {
        inputs: {
          'dry-run': expect.objectContaining({ type: 'boolean', default: false }),
        },
      },
    });
  });
});

describe('权限、环境、并发', () => {
  test('顶层不给权限；plan、build 只读，publish、index 能写', () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual(['plan', 'build', 'publish', 'index']);
    expect(job('plan').permissions).toEqual({ contents: 'read' });
    expect(job('build').permissions).toEqual({ contents: 'read' });
    expect(job('publish').permissions).toEqual({ contents: 'write' });
    expect(job('index').permissions).toEqual({ contents: 'write' });
  });

  test('只有 build、index 进 publish 环境（名字跟生成钥匙时写机密的环境是同一个）', () => {
    const inEnvironment = Object.entries(workflow.jobs)
      .filter(([, current]) => current.environment !== undefined)
      .map(([name, current]) => `${name}：${current.environment ?? ''}`);
    expect(inEnvironment).toEqual([
      `build：${PUBLISH_ENVIRONMENT}`,
      `index：${PUBLISH_ENVIRONMENT}`,
    ]);
  });

  test('整次运行进并发组 publish-beta 排队；改总清单的 index 另进 openatelier-index（跟撤回共用）；都不取消在跑的', () => {
    expect(workflow.concurrency).toEqual({ group: 'publish-beta', 'cancel-in-progress': false });
    const grouped = Object.entries(workflow.jobs).filter(
      ([, current]) => current.concurrency !== undefined,
    );
    expect(grouped.map(([name]) => name)).toEqual(['index']);
    expect(job('index').concurrency).toEqual({
      group: 'openatelier-index',
      'cancel-in-progress': false,
    });
  });

  test('build 在 macOS arm64 上跑，时限 45 分钟', () => {
    expect(job('build')['runs-on']).toBe('macos-15');
    expect(job('build')['timeout-minutes']).toBe(45);
  });

  test('要算版本号、读撤回记号的 job 取完整历史和 tag', () => {
    const checkouts = ['plan', 'build', 'index'].map((name) => ({
      name,
      fetchDepth: checkoutOf(name).with?.['fetch-depth'],
    }));
    expect(checkouts).toEqual(['plan', 'build', 'index'].map((name) => ({ name, fetchDepth: 0 })));
  });

  test('checkout 都不把令牌留在 .git/config 里：后面装依赖时安装脚本读不到（gh 用的是 GH_TOKEN）', () => {
    const persisted = Object.keys(workflow.jobs).filter(
      (name) => checkoutOf(name).with?.['persist-credentials'] !== false,
    );
    expect(persisted).toEqual([]);
  });

  test('拿机密的 job 不从缓存恢复依赖', () => {
    const cached = ['build', 'index'].filter((name) =>
      job(name).steps.some((step) => step.with?.cache !== undefined),
    );
    expect(cached).toEqual([]);
  });

  test('第三方 action 都钉到提交号', () => {
    const unpinned = Object.values(workflow.jobs)
      .flatMap((current) => current.steps)
      .map((step) => step.uses)
      .filter((uses) => uses !== undefined && !/@[0-9a-f]{40}$/.test(uses));
    expect(unpinned).toEqual([]);
  });
});

describe('机密', () => {
  test('签名证书只给 build 的打包那一步，清单私钥只给 index 的签名那一步', () => {
    expect(secretUses()).toEqual([
      `build「打包并签名」：${SIGNING_SECRETS.p12}`,
      `build「打包并签名」：${SIGNING_SECRETS.p12Password}`,
      `index「签总清单」：${SIGNING_SECRETS.indexKey}`,
    ]);
  });

  test('拿机密的步骤只放在 env 上', () => {
    const packaging = stepNamed('build', '打包并签名');
    expect(JSON.stringify({ ...packaging, env: undefined })).not.toContain('secrets.');
    expect(packaging.env).toEqual({
      [SIGNING_SECRETS.p12]: `\${{ secrets.${SIGNING_SECRETS.p12} }}`,
      [SIGNING_SECRETS.p12Password]: `\${{ secrets.${SIGNING_SECRETS.p12Password} }}`,
    });
    expect(stepNamed('index', '签总清单').env).toEqual({
      [SIGNING_SECRETS.indexKey]: `\${{ secrets.${SIGNING_SECRETS.indexKey} }}`,
    });
  });

  test('build 先装依赖、下好 Electron，再拿证书：这两步的下载和安装脚本读不到证书', () => {
    const names = job('build').steps.map((step) => step.name);
    const order = ['装依赖', '下载 Electron', '打包并签名'].map((name) => names.indexOf(name));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual(order.toSorted((left, right) => left - right));
  });

  test('空壳版跟正式包在同一步签，只冒烟不上传', () => {
    const lines = (stepNamed('build', '打包并签名').run ?? '').trim().split('\n');
    expect(lines).toEqual([
      'pnpm package:app --out "$RUNNER_TEMP/app" --result "$RUNNER_TEMP/app/result.json"',
      'pnpm package:app --empty-shell --out "$RUNNER_TEMP/empty-shell"',
    ]);
    expect(JSON.stringify(job('build').steps)).not.toContain('empty-shell/');
  });
});

describe('发布开关', () => {
  test('开关和 dry-run 只交给 plan，由它算出 is-publishing', () => {
    expect(stepNamed('plan', '算这次要做什么').env).toEqual({
      GH_TOKEN: '${{ github.token }}',
      [PIPELINE_ENV.publishEnabled]: '${{ vars.OA_PUBLISH_ENABLED }}',
      [PIPELINE_ENV.dryRun]: '${{ inputs.dry-run }}',
    });
    const elsewhere = Object.entries(workflow.jobs)
      .filter(([name]) => name !== 'plan')
      .map(([, current]) => JSON.stringify(current));
    expect(elsewhere.join('')).not.toContain('OA_PUBLISH_ENABLED');
  });

  test('只有 plan 判定要发时才构建；开关开着才发布软件', () => {
    expect(job('build').if).toBe("needs.plan.outputs.decision == 'publish'");
    expect(job('publish').if).toBe(
      "needs.plan.outputs.decision == 'publish' && needs.plan.outputs.is-publishing == 'true'",
    );
    expect(job('publish').environment).toBeUndefined();
  });

  test('index：什么都不用做时不跑；build、publish 失败了不跑，没跑（只补总清单、dry-run）照样跑', () => {
    const condition = job('index').if ?? '';
    expect(condition).toContain("needs.plan.outputs.decision != 'nothing'");
    expect(condition).toContain('!cancelled()');
    expect(condition).toContain(`contains(fromJSON('["success", "skipped"]'), needs.build.result)`);
    expect(condition).toContain(
      `contains(fromJSON('["success", "skipped"]'), needs.publish.result)`,
    );
  });

  test('开关开着才发布总清单，关着就把签好的总清单留成工作流产物', () => {
    expect(stepNamed('index', '发布总清单').if).toBe("needs.plan.outputs.is-publishing == 'true'");
    expect(stepNamed('index', '留下没发布的总清单').if).toBe(
      "needs.plan.outputs.is-publishing != 'true'",
    );
  });

  test('首发演练：仓库变量打开时，在签完之后、发布总清单之前失败', () => {
    const names = job('index').steps.map((step) => step.name);
    const rehearsal = names.indexOf('首发演练：总清单故意失败');
    expect(stepNamed('index', '首发演练：总清单故意失败').if).toBe(
      "vars.OA_REHEARSE_INDEX_FAILURE == 'true'",
    );
    expect(rehearsal).toBeGreaterThan(names.indexOf('签总清单'));
    expect(rehearsal).toBeLessThan(names.indexOf('发布总清单'));
  });
});
