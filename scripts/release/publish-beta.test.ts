/**
 * 钉住发布工作流 `.github/workflows/publish-beta.yml` 的结构（需求 0184；插件 0247）：触发条件、权限、环境、并发组、
 * 机密挂在哪、发布开关、插件代码在哪跑这些「改错了就出事」的地方按结构核一遍。
 */
import { describe, expect, test } from 'vitest';
import { PIPELINE_ENV } from './pipeline-environment.ts';
import { pluginArtifactNameOf } from './plugin-release.ts';
import { PUBLISH_ENVIRONMENT, SIGNING_SECRETS } from './signing-keys.ts';
import { readWorkflow } from './testing/workflow-file.ts';

const { workflow, job, checkoutOf, stepNamed, secretUses, unpinnedActions } =
  readWorkflow('publish-beta.yml');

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
  test('顶层不给权限；plan、两种 build、sign-plugin 只读，两种 publish、index 能写', () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual([
      'plan',
      'build',
      'publish',
      'build-plugin',
      'sign-plugin',
      'publish-plugins',
      'index',
    ]);
    for (const name of ['plan', 'build', 'build-plugin', 'sign-plugin']) {
      expect(job(name).permissions).toEqual({ contents: 'read' });
    }
    for (const name of ['publish', 'publish-plugins', 'index']) {
      expect(job(name).permissions).toEqual({ contents: 'write' });
    }
  });

  test('只有 build、sign-plugin、index 进 publish 环境（名字跟生成钥匙时写机密的环境是同一个）', () => {
    const inEnvironment = Object.entries(workflow.jobs)
      .filter(([, current]) => current.environment !== undefined)
      .map(([name, current]) => `${name}：${current.environment ?? ''}`);
    expect(inEnvironment).toEqual([
      `build：${PUBLISH_ENVIRONMENT}`,
      `sign-plugin：${PUBLISH_ENVIRONMENT}`,
      `index：${PUBLISH_ENVIRONMENT}`,
    ]);
  });

  test('整次运行进并发组 publish-beta 排队；真发布时 index 另进 openatelier-index（跟撤回共用），dry-run 的不进；都不取消在跑的', () => {
    expect(workflow.concurrency).toEqual({ group: 'publish-beta', 'cancel-in-progress': false });
    const grouped = Object.entries(workflow.jobs).filter(
      ([, current]) => current.concurrency !== undefined,
    );
    expect(grouped.map(([name]) => name)).toEqual(['index']);
    // dry-run 不发布总清单，进了这个组只会顶掉在等的撤回重算
    expect(job('index').concurrency).toEqual({
      group:
        "${{ needs.plan.outputs.is-publishing == 'true' && 'openatelier-index' || format('openatelier-index-dry-run-{0}', github.run_id) }}",
      'cancel-in-progress': false,
    });
  });

  test('build 在 macOS arm64 上跑，时限 45 分钟', () => {
    expect(job('build')['runs-on']).toBe('macos-15');
    expect(job('build')['timeout-minutes']).toBe(45);
  });

  test('要算版本号、读撤回记号的 job 取完整历史和 tag', () => {
    const names = ['plan', 'build', 'build-plugin', 'index'];
    const checkouts = names.map((name) => ({
      name,
      fetchDepth: checkoutOf(name).with?.['fetch-depth'],
    }));
    expect(checkouts).toEqual(names.map((name) => ({ name, fetchDepth: 0 })));
  });

  test('checkout 都不把令牌留在 .git/config 里：后面装依赖时安装脚本读不到（gh 用的是 GH_TOKEN）', () => {
    const persisted = Object.keys(workflow.jobs).filter(
      (name) => checkoutOf(name).with?.['persist-credentials'] !== false,
    );
    expect(persisted).toEqual([]);
  });

  test('拿机密的 job 不从缓存恢复依赖', () => {
    const cached = ['build', 'sign-plugin', 'index'].filter((name) =>
      job(name).steps.some((step) => step.with?.cache !== undefined),
    );
    expect(cached).toEqual([]);
  });

  test('第三方 action 都钉到提交号', () => {
    expect(unpinnedActions()).toEqual([]);
  });
});

describe('机密', () => {
  test('签名证书只给 build 的打包那一步，清单私钥只给签插件包、签总清单那两步', () => {
    expect(secretUses()).toEqual([
      `build「打包并签名」：${SIGNING_SECRETS.p12}`,
      `build「打包并签名」：${SIGNING_SECRETS.p12Password}`,
      `sign-plugin「签插件包」：${SIGNING_SECRETS.indexKey}`,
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
    const signing = stepNamed('sign-plugin', '签插件包');
    expect(JSON.stringify({ ...signing, env: undefined })).not.toContain('secrets.');
    expect(signing.env).toEqual({
      PACKAGE: '${{ steps.check.outputs.file }}',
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
    expect(job('build').if).toBe("needs.plan.outputs.app-decision == 'publish'");
    expect(job('publish').if).toBe(
      "needs.plan.outputs.app-decision == 'publish' && needs.plan.outputs.is-publishing == 'true'",
    );
    expect(job('publish').environment).toBeUndefined();
  });

  test('index：软件要发、总清单不是最新的、或者发了插件才跑；前面的 job 失败了不跑，没跑照样跑', () => {
    const condition = job('index').if ?? '';
    expect(condition).toContain(
      "(needs.plan.outputs.index == 'rebuild' || needs.publish-plugins.outputs.published == 'true')",
    );
    expect(condition).toContain('!cancelled()');
    for (const name of ['build', 'publish', 'build-plugin', 'sign-plugin', 'publish-plugins']) {
      expect(condition).toContain(
        `contains(fromJSON('["success", "skipped"]'), needs.${name}.result)`,
      );
    }
    expect(job('index').needs).toEqual([
      'plan',
      'build',
      'publish',
      'build-plugin',
      'sign-plugin',
      'publish-plugins',
    ]);
  });

  test('dry-run 时把这次的 plan 和打包结果下到同一个目录，当作待发布的那一版交给重算', () => {
    const isPending =
      "needs.plan.outputs.app-decision == 'publish' && needs.plan.outputs.is-publishing != 'true'";
    const downloads = job('index')
      .steps.filter((step) => step.uses?.startsWith('actions/download-artifact@') === true)
      .map((step) => ({ if: step.if, with: step.with }));
    expect(downloads).toEqual([
      { if: isPending, with: { name: 'plan', path: '${{ runner.temp }}/pending' } },
      { if: isPending, with: { name: 'app-result', path: '${{ runner.temp }}/pending' } },
    ]);
    const rebuild = stepNamed('index', '重算总清单').run ?? '';
    expect(rebuild).toContain(
      'pending=(--pending-plan "$RUNNER_TEMP/pending/plan.json" --pending-result "$RUNNER_TEMP/pending/result.json")',
    );
    expect(rebuild).toContain(
      'pnpm release:build-index --dir "$RUNNER_TEMP/index" "${pending[@]}"',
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

describe('插件（需求 0247）', () => {
  const PLUGIN_MATRIX = { matrix: { plugin: '${{ fromJSON(needs.plan.outputs.plugins) }}' } };

  test('plan 把要构建的插件交给构建、签名的 matrix：一个插件一个 job', () => {
    expect(job('plan').outputs).toEqual({
      'app-decision': '${{ steps.plan.outputs.app-decision }}',
      'is-publishing': '${{ steps.plan.outputs.is-publishing }}',
      index: '${{ steps.plan.outputs.index }}',
      plugins: '${{ steps.plan.outputs.plugins }}',
    });
    expect(job('build-plugin').if).toBe("needs.plan.outputs.plugins != '[]'");
    expect(job('build-plugin').strategy).toEqual(PLUGIN_MATRIX);
    expect(job('sign-plugin').needs).toEqual(['plan', 'build-plugin']);
    expect(job('sign-plugin').strategy).toEqual(PLUGIN_MATRIX);
  });

  test('插件代码只在 build-plugin 里跑：它不进 publish 环境、没有机密；别的 job 都不调打包', () => {
    expect(job('build-plugin').environment).toBeUndefined();
    expect(JSON.stringify(job('build-plugin'))).not.toContain('secrets.');
    expect(stepNamed('build-plugin', '构建插件').run).toBe(
      'pnpm release:build-plugin --plan "$RUNNER_TEMP/plan/plan.json" --plugin "$PLUGIN" --out "$RUNNER_TEMP/build"',
    );
    const elsewhere = Object.entries(workflow.jobs)
      .filter(([name]) => name !== 'build-plugin')
      .map(([, current]) => JSON.stringify(current));
    expect(elsewhere.join('')).not.toMatch(/release:build-plugin|package:plugin/);
  });

  test('matrix 的插件 id 只经 env 进命令，不直接拼进 run', () => {
    const runs = ['build-plugin', 'sign-plugin'].flatMap((name) =>
      job(name).steps.map((step) => step.run ?? ''),
    );
    expect(runs.join('\n')).not.toContain('${{');
  });

  test('签名 job 只下自己那个插件的构建产物，先核后签，只签核出来的那个包', () => {
    const downloads = job('sign-plugin')
      .steps.filter((step) => step.uses?.startsWith('actions/download-artifact@') === true)
      .map((step) => step.with?.name);
    expect(downloads).toEqual(['plan', 'build-plugin-${{ matrix.plugin }}']);
    const names = job('sign-plugin').steps.map((step) => step.name);
    expect(names.indexOf('核插件包')).toBeLessThan(names.indexOf('签插件包'));
    expect(stepNamed('sign-plugin', '签插件包')).toMatchObject({
      if: "steps.check.outputs.file != ''",
      run: 'pnpm sign:plugin "$PACKAGE"',
    });
    const upload = job('sign-plugin').steps.find(
      (step) => step.uses?.startsWith('actions/upload-artifact@') === true,
    );
    expect(upload?.with?.name).toBe(pluginArtifactNameOf('${{ matrix.plugin }}'));
  });

  test('开关开着才发布插件，不进 publish 环境，发没发交给 index', () => {
    expect(job('publish-plugins').if).toBe(
      "needs.plan.outputs.plugins != '[]' && needs.plan.outputs.is-publishing == 'true'",
    );
    expect(job('publish-plugins').environment).toBeUndefined();
    expect(job('publish-plugins').outputs).toEqual({
      published: '${{ steps.publish.outputs.published }}',
    });
    const download = job('publish-plugins').steps.find((step) => step.with?.pattern !== undefined);
    expect(download?.with?.pattern).toBe(pluginArtifactNameOf('*'));
  });
});
