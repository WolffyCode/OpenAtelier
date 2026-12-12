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

/**
 * 「构建插件」那一步的 shell 拆成命令再拆成参数（认双引号、续行），只许两条命令：建输出目录、docker run。docker run 的参数
 * 逐个跟白名单比，多一个、少一个、换个写法（`--volume=…`、`-v`、`--env=名字`）都算问题。插件代码只在这个容器里跑，
 * 这条测试守的是安全边界（需求 0247 复审 N1）。
 */
const CONTAINER_OUTPUT = '$RUNNER_TEMP/plugin-build/out';
const ALLOWED_CONTAINER_RUN = [
  'docker',
  'run',
  '--rm',
  '--network',
  'none',
  '--user',
  '$(id -u):$(id -g)',
  '--volume',
  '$GITHUB_WORKSPACE:/repo:ro',
  '--volume',
  '$RUNNER_TEMP/plan:/plan:ro',
  '--volume',
  `${CONTAINER_OUTPUT}:/out`,
  '--workdir',
  '/repo',
  '--env',
  'HOME=/tmp',
  '--env',
  'GIT_CONFIG_COUNT=1',
  '--env',
  'GIT_CONFIG_KEY_0=safe.directory',
  '--env',
  'GIT_CONFIG_VALUE_0=/repo',
  '--env',
  'OA_PLAN_SHA256=$PLAN_SHA256',
  '$PLUGIN_BUILD_IMAGE',
  'node',
  'scripts/release/build-plugin-release.ts',
  '--plan',
  '/plan/plan.json',
  '--plugin',
  '$PLUGIN',
  '--out',
  '/out',
];

function shellWordsOf(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2] ?? '');
}

function containerRunProblemsOf(run: string): string[] {
  const commands = run
    .replaceAll('\\\n', ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const [mkdir, dockerRun, ...rest] = commands;
  const problems: string[] = [];
  if (mkdir !== `mkdir -p "${CONTAINER_OUTPUT}"`) {
    problems.push(`第一条命令应当是建输出目录：${mkdir ?? '（没有）'}`);
  }
  if (rest.length > 0) {
    problems.push(`多出来的命令：${rest.join(' / ')}`);
  }
  const words = shellWordsOf(dockerRun ?? '');
  const length = Math.max(words.length, ALLOWED_CONTAINER_RUN.length);
  const mismatch = Array.from({ length }, (_, index) => index).find(
    (index) => words[index] !== ALLOWED_CONTAINER_RUN[index],
  );
  if (mismatch !== undefined) {
    problems.push(
      `docker run 第 ${String(mismatch)} 个参数是 ${words[mismatch] ?? '（没有）'}，应当是 ${ALLOWED_CONTAINER_RUN[mismatch] ?? '（没有）'}`,
    );
  }
  return problems;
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
  test('顶层不给权限；plan、两种 build、sign-plugin、seeds 只读，两种 publish、index 能写', () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual([
      'plan',
      'build',
      'publish',
      'build-plugin',
      'sign-plugin',
      'seeds',
      'publish-plugins',
      'index',
    ]);
    for (const name of ['plan', 'build', 'build-plugin', 'sign-plugin', 'seeds']) {
      expect(job(name).permissions).toEqual({ contents: 'read' });
    }
    for (const name of ['publish', 'publish-plugins', 'index']) {
      expect(job(name).permissions).toEqual({ contents: 'write' });
    }
  });

  test('只有 build、sign-plugin、seeds、index 进 publish 环境（名字跟生成钥匙时写机密的环境是同一个）', () => {
    const inEnvironment = Object.entries(workflow.jobs)
      .filter(([, current]) => current.environment !== undefined)
      .map(([name, current]) => `${name}：${current.environment ?? ''}`);
    expect(inEnvironment).toEqual([
      `build：${PUBLISH_ENVIRONMENT}`,
      `sign-plugin：${PUBLISH_ENVIRONMENT}`,
      `seeds：${PUBLISH_ENVIRONMENT}`,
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
    const names = ['plan', 'build', 'build-plugin', 'seeds', 'index'];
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
    const cached = ['build', 'sign-plugin', 'seeds', 'index'].filter((name) =>
      job(name).steps.some((step) => step.with?.cache !== undefined),
    );
    expect(cached).toEqual([]);
  });

  test('第三方 action 都钉到提交号', () => {
    expect(unpinnedActions()).toEqual([]);
  });
});

describe('机密', () => {
  test('签名证书只给 build 的打包那一步，清单私钥只给签插件包、签种子清单、签总清单那三步', () => {
    expect(secretUses()).toEqual([
      `build「打包并签名」：${SIGNING_SECRETS.p12}`,
      `build「打包并签名」：${SIGNING_SECRETS.p12Password}`,
      `sign-plugin「签插件包」：${SIGNING_SECRETS.indexKey}`,
      `seeds「定安装包带的插件」：${SIGNING_SECRETS.indexKey}`,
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

  test('只打一个正式包，带 seeds 交来的插件包（需求 0268），不默认空壳', () => {
    const lines = (stepNamed('build', '打包并签名').run ?? '').trim().split('\n');
    expect(lines).toEqual([
      'pnpm package:app --seeds "$RUNNER_TEMP/seeds" --out "$RUNNER_TEMP/app" --result "$RUNNER_TEMP/app/result.json"',
    ]);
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

  test('只有 plan 判定要发、种子定好了才构建；构建成了、开关开着才发布软件；上游有跳过的也不被一起跳过（需求 0268）', () => {
    expect(job('build').needs).toEqual(['plan', 'seeds']);
    expect(job('build').if).toBe(
      "!cancelled() && needs.plan.result == 'success' && needs.seeds.result == 'success' && needs.plan.outputs.app-decision == 'publish'",
    );
    expect(job('publish').needs).toEqual(['plan', 'build', 'publish-plugins']);
    expect(job('publish').if).toBe(
      "!cancelled() && needs.plan.result == 'success' && needs.build.result == 'success' && contains(fromJSON('[\"success\", \"skipped\"]'), needs.publish-plugins.result) && needs.plan.outputs.is-publishing == 'true'",
    );
    expect(job('publish').environment).toBeUndefined();
  });

  test('index：软件要发、总清单不是最新的、发了插件、或者 dry-run 有插件要发才跑；软件的 job 失败了不跑，插件的 job 只等跑完、挂了也照样跑', () => {
    const condition = job('index').if ?? '';
    expect(condition).toContain(
      "(needs.plan.outputs.index == 'rebuild' || needs.publish-plugins.outputs.published == 'true' || (needs.plan.outputs.is-publishing != 'true' && needs.plan.outputs.plugins != '[]'))",
    );
    expect(condition).toContain('!cancelled()');
    for (const name of ['build', 'publish']) {
      expect(condition).toContain(
        `contains(fromJSON('["success", "skipped"]'), needs.${name}.result)`,
      );
    }
    // 插件挂了不能挡住软件的总清单（需求 0247 一审 M4）
    for (const name of ['build-plugin', 'sign-plugin', 'publish-plugins']) {
      expect(condition).not.toContain(`needs.${name}.result`);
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

  test('dry-run 时把这次的 plan、打包结果、签好的插件下到同一个目录，当作待发布的交给重算（需求 0249）', () => {
    const isAppPending =
      "needs.plan.outputs.app-decision == 'publish' && needs.plan.outputs.is-publishing != 'true'";
    const arePluginsPending =
      "needs.plan.outputs.plugins != '[]' && needs.plan.outputs.is-publishing != 'true'";
    const isAnythingPending =
      "needs.plan.outputs.is-publishing != 'true' && (needs.plan.outputs.app-decision == 'publish' || needs.plan.outputs.plugins != '[]')";
    const downloads = job('index')
      .steps.filter((step) => step.uses?.startsWith('actions/download-artifact@') === true)
      .map((step) => ({ if: step.if, with: step.with }));
    expect(downloads).toEqual([
      { if: isAnythingPending, with: { name: 'plan', path: '${{ runner.temp }}/pending' } },
      { if: isAppPending, with: { name: 'app-result', path: '${{ runner.temp }}/pending' } },
      {
        if: arePluginsPending,
        with: { pattern: pluginArtifactNameOf('*'), path: '${{ runner.temp }}/pending/signed' },
      },
    ]);
    const rebuild = stepNamed('index', '重算总清单').run ?? '';
    // 签名 job 全挂、一个产物都没下到时目录也在，重算那一步照样核、报缺了哪个
    for (const argument of [
      'mkdir -p "$RUNNER_TEMP/pending/signed"',
      'pending+=(--pending-plan "$RUNNER_TEMP/pending/plan.json" --pending-plugins "$RUNNER_TEMP/pending/signed")',
      'pending+=(--pending-result "$RUNNER_TEMP/pending/result.json")',
    ]) {
      expect(rebuild).toContain(argument);
    }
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
      'plan-sha256': '${{ steps.plan.outputs.plan-sha256 }}',
    });
    expect(job('build-plugin').if).toBe("needs.plan.outputs.plugins != '[]'");
    expect(job('build-plugin').strategy).toEqual(PLUGIN_MATRIX);
    expect(job('sign-plugin').needs).toEqual(['plan', 'build-plugin']);
    expect(job('sign-plugin').strategy).toEqual(PLUGIN_MATRIX);
  });

  test('插件代码只在 build-plugin 的容器里跑：它不进 publish 环境、没有机密；别的 job、别的步骤都不调打包', () => {
    expect(job('build-plugin').environment).toBeUndefined();
    expect(JSON.stringify(job('build-plugin'))).not.toContain('secrets.');
    const building = job('build-plugin').steps.filter((step) =>
      /build-plugin-release\.ts|release:build-plugin|package:plugin/.test(step.run ?? ''),
    );
    expect(building.map((step) => step.name)).toEqual(['构建插件']);
    expect(stepNamed('build-plugin', '构建插件').run).toContain('docker run ');
    const elsewhere = Object.entries(workflow.jobs)
      .filter(([name]) => name !== 'build-plugin')
      .map(([, current]) => JSON.stringify(current));
    expect(elsewhere.join('')).not.toMatch(
      /build-plugin-release|release:build-plugin|package:plugin/,
    );
  });

  test('容器：docker run 的参数逐个按白名单核，只许这几个、恰好这些值（需求 0247 一审 M2、复审 N1）', () => {
    const run = stepNamed('build-plugin', '构建插件').run ?? '';
    expect(containerRunProblemsOf(run)).toEqual([]);
    expect(run).not.toMatch(/TOKEN|ACTIONS_/);
    expect(job('build-plugin').env?.PLUGIN_BUILD_IMAGE).toMatch(
      /^node:24\.23\.0-bookworm@sha256:[0-9a-f]{64}$/,
    );
    const names = job('build-plugin').steps.map((step) => step.name);
    expect(names.indexOf('拉构建镜像')).toBeLessThan(names.indexOf('构建插件'));
  });

  test.each([
    ['带等号的挂载', '--volume=$HOME:/h'],
    ['短写的挂载', '-v $HOME:/h'],
    ['带等号、不带值的环境变量（会把宿主的值带进去）', '--env=ACTIONS_RUNTIME_TOKEN'],
    ['不带值的环境变量', '--env GH_TOKEN'],
    ['带等号的网络', '--network=host'],
    ['放宽隔离', '--privileged'],
    ['挂 docker.sock', '--mount type=bind,src=/var/run/docker.sock,dst=/s'],
    ['后台跑', '--detach'],
  ])('白名单核得出多出来的参数：%s', (_, extra) => {
    const run = stepNamed('build-plugin', '构建插件').run ?? '';
    const widened = run.replace('docker run --rm', `docker run ${extra} --rm`);
    expect(containerRunProblemsOf(widened)).not.toEqual([]);
  });

  test('白名单也核得出多出来的命令、改掉的挂载', () => {
    const run = stepNamed('build-plugin', '构建插件').run ?? '';
    expect(containerRunProblemsOf(`${run}\ncat /etc/passwd`)).not.toEqual([]);
    expect(
      containerRunProblemsOf(run.replace('$GITHUB_WORKSPACE:/repo:ro', '$GITHUB_WORKSPACE:/repo')),
    ).not.toEqual([]);
    expect(
      containerRunProblemsOf(
        run.replace('$RUNNER_TEMP/plugin-build/out:/out', '$RUNNER_TEMP:/out'),
      ),
    ).not.toEqual([]);
  });

  test('容器写出来的先核再传：「核构建产物」在上传前，传的就是输出目录', () => {
    const steps = job('build-plugin').steps;
    const checkIndex = steps.findIndex((step) => step.name === '核构建产物');
    const uploadIndex = steps.findIndex(
      (step) => step.uses?.startsWith('actions/upload-artifact@') === true,
    );
    expect(checkIndex).toBeGreaterThan(steps.findIndex((step) => step.name === '构建插件'));
    expect(checkIndex).toBeLessThan(uploadIndex);
    expect(steps[uploadIndex]?.with?.path).toBe('${{ runner.temp }}/plugin-build/out');
  });

  test('只有 macOS 的 build 装依赖时跑安装脚本；别的 job 都 --ignore-scripts（插件包的脚本会在装依赖时执行）', () => {
    const installs = Object.entries(workflow.jobs).map(([name, current]) => ({
      name,
      run: current.steps.find((step) => step.name === '装依赖')?.run,
    }));
    expect(installs).toEqual(
      Object.keys(workflow.jobs).map((name) => ({
        name,
        run:
          name === 'build'
            ? 'pnpm install --frozen-lockfile'
            : 'pnpm install --frozen-lockfile --ignore-scripts',
      })),
    );
    for (const name of Object.keys(workflow.jobs).filter((current) => current !== 'build')) {
      const names = job(name).steps.map((step) => step.name);
      expect(names.indexOf('构建 vendor')).toBe(names.indexOf('装依赖') + 1);
    }
  });

  test('跑插件代码的 build-plugin 不从缓存恢复依赖，也就不往缓存里存', () => {
    expect(job('build-plugin').steps.some((step) => step.with?.cache !== undefined)).toBe(false);
  });

  test('plan.json、软件的打包结果按 job 输出带的 sha256 核过才用（需求 0247 一审 M2）', () => {
    expect(job('plan').outputs?.['plan-sha256']).toBe('${{ steps.plan.outputs.plan-sha256 }}');
    expect(job('build').outputs).toEqual({
      'result-sha256': '${{ steps.digest.outputs.result-sha256 }}',
    });
    const planHash = '${{ needs.plan.outputs.plan-sha256 }}';
    const resultHash = '${{ needs.build.outputs.result-sha256 }}';
    expect(stepNamed('publish', '发布软件').env).toMatchObject({
      [PIPELINE_ENV.planSha256]: planHash,
      [PIPELINE_ENV.appResultSha256]: resultHash,
    });
    expect(stepNamed('index', '重算总清单').env).toMatchObject({
      [PIPELINE_ENV.planSha256]: planHash,
      [PIPELINE_ENV.appResultSha256]: resultHash,
    });
    for (const [name, step] of [
      ['build-plugin', '核构建产物'],
      ['sign-plugin', '核插件包'],
      ['seeds', '定安装包带的插件'],
      ['publish-plugins', '发布插件'],
    ] as const) {
      expect(stepNamed(name, step).env?.[PIPELINE_ENV.planSha256]).toBe(planHash);
    }
    expect(stepNamed('build-plugin', '构建插件').env?.PLAN_SHA256).toBe(planHash);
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

describe('安装包带的插件包（需求 0268）', () => {
  test('seeds 等签名 job 跑完（没插件要发时它被跳过也照样跑），只在要发软件时跑', () => {
    expect(job('seeds').needs).toEqual(['plan', 'sign-plugin']);
    expect(job('seeds').if).toBe(
      "!cancelled() && needs.plan.result == 'success' && needs.plan.outputs.app-decision == 'publish'",
    );
    expect(job('seeds')['runs-on']).toBe('ubuntu-24.04');
  });

  test('seeds 下 plan 和全部签好的插件，定好、签好以后传成 seeds，build 打包前下它', () => {
    const downloads = job('seeds')
      .steps.filter((step) => step.uses?.startsWith('actions/download-artifact@') === true)
      .map((step) => step.with?.name ?? step.with?.pattern);
    expect(downloads).toEqual(['plan', pluginArtifactNameOf('*')]);
    expect(stepNamed('seeds', '定安装包带的插件')).toMatchObject({
      run: 'pnpm release:seeds --plan "$RUNNER_TEMP/plan/plan.json" --signed "$RUNNER_TEMP/signed" --out "$RUNNER_TEMP/seeds"',
      env: {
        GH_TOKEN: '${{ github.token }}',
        [PIPELINE_ENV.planSha256]: '${{ needs.plan.outputs.plan-sha256 }}',
        [PIPELINE_ENV.signPluginResult]: '${{ needs.sign-plugin.result }}',
        [SIGNING_SECRETS.indexKey]: `\${{ secrets.${SIGNING_SECRETS.indexKey} }}`,
      },
    });
    const upload = job('seeds').steps.find(
      (step) => step.uses?.startsWith('actions/upload-artifact@') === true,
    );
    expect(upload?.with).toMatchObject({ name: 'seeds', path: '${{ runner.temp }}/seeds' });
    const names = job('build').steps.map((step) => step.with?.name ?? step.name);
    expect(names.indexOf('seeds')).toBeLessThan(names.indexOf('打包并签名'));
  });
});

type JobResult = 'success' | 'failure' | 'skipped' | 'cancelled';

/** 一次运行里上游各 job 的结果和输出（`<job>.<输出名>`），判 `if:` 用。 */
interface RunState {
  readonly results: Readonly<Record<string, JobResult>>;
  readonly outputs: Readonly<Record<string, string>>;
}

const NEEDS_TERM = /^needs\.([\w-]+)\.(?:result|outputs\.([\w-]+)) (==|!=) '([^']*)'$/;
const CONTAINS_TERM = /^contains\(fromJSON\('(\[[^']*\])'\), needs\.([\w-]+)\.result\)$/;
const STATUS_FUNCTION = /\b(?:success|failure|always|cancelled)\(\)/;

function directNeedsOf(name: string): readonly string[] {
  const { needs } = job(name);
  return typeof needs === 'string' ? [needs] : (needs ?? []);
}

// 一项：`!cancelled()`（这里不判整次运行被取消）、`contains(fromJSON('[…]'), needs.<job>.result)`、`needs.<job>.… ==|!= '值'`
function termHolds(term: string, state: RunState): boolean {
  if (term === '!cancelled()') {
    return true;
  }
  const contains = CONTAINS_TERM.exec(term);
  if (contains !== null) {
    const [, list = '[]', upstream = ''] = contains;
    const allowed: unknown = JSON.parse(list);
    return Array.isArray(allowed) && allowed.includes(state.results[upstream]);
  }
  const match = NEEDS_TERM.exec(term);
  if (match === null) {
    throw new Error(`认不出的条件：${term}`);
  }
  const [, upstream = '', output, operator, expected] = match;
  const actual =
    output === undefined ? state.results[upstream] : state.outputs[`${upstream}.${output}`];
  return operator === '==' ? actual === expected : actual !== expected;
}

/**
 * 照 GitHub 的规则判一个 job 跑不跑：`if:` 里没写状态函数（`success()`、`failure()`、`always()`、`cancelled()`、
 * `!cancelled()`）时等于前面加了 `success() &&`，直接上游有一个不是 success 就不跑（0268 一审 S2）；再按 `&&` 连起来的每一项判。
 * 只认这几个 job 用的写法，别的写法直接报错，免得改了条件这里悄悄判错。
 */
function runsWhen(name: string, state: RunState): boolean {
  const condition = job(name).if ?? '';
  const isImplicitSuccess = !STATUS_FUNCTION.test(condition);
  const hasUpstreamNotSucceeded = directNeedsOf(name).some(
    (upstream) => state.results[upstream] !== 'success',
  );
  if (isImplicitSuccess && hasUpstreamNotSucceeded) {
    return false;
  }
  return condition === '' || condition.split(' && ').every((term) => termHolds(term, state));
}

describe('上游失败、跳过时谁跑谁不跑（需求 0268）', () => {
  const OUTPUTS = {
    'plan.app-decision': 'publish',
    'plan.is-publishing': 'true',
    'plan.plugins': '["openatelier.canvas"]',
  };
  const ALL_GOOD: Readonly<Record<string, JobResult>> = {
    plan: 'success',
    'build-plugin': 'success',
    'sign-plugin': 'success',
    seeds: 'success',
    build: 'success',
    'publish-plugins': 'success',
  };
  function runs(name: string, results: Partial<Record<string, JobResult>>): boolean {
    const merged = Object.fromEntries(
      Object.entries({ ...ALL_GOOD, ...results }).filter(
        (entry): entry is [string, JobResult] => entry[1] !== undefined,
      ),
    );
    return runsWhen(name, { results: merged, outputs: OUTPUTS });
  }

  test('没插件要发（插件那几个 job 都跳过）：seeds、build、publish 照样跑', () => {
    const results = {
      'build-plugin': 'skipped',
      'sign-plugin': 'skipped',
      'publish-plugins': 'skipped',
    } as const;
    expect(['seeds', 'build', 'publish'].map((name) => runs(name, results))).toEqual([
      true,
      true,
      true,
    ]);
  });

  test('build 失败、被跳过：publish 不跑，不发半成品', () => {
    expect(runs('publish', { build: 'failure' })).toBe(false);
    expect(runs('publish', { build: 'skipped' })).toBe(false);
    expect(runs('publish', { build: 'cancelled' })).toBe(false);
  });

  test('seeds 失败（种子插件没签成）：build 不跑', () => {
    expect(runs('build', { seeds: 'failure' })).toBe(false);
    expect(runs('build', { seeds: 'skipped' })).toBe(false);
  });

  test('plan 失败：seeds、build、publish 都不跑', () => {
    for (const name of ['seeds', 'build', 'publish']) {
      expect(runs(name, { plan: 'failure' })).toBe(false);
    }
  });

  test('没写状态函数的 job：直接上游跳过、失败，它跟着不跑（GitHub 隐含的 success()，一审 S2）', () => {
    expect(runs('publish-plugins', {})).toBe(true);
    expect(runs('publish-plugins', { 'sign-plugin': 'skipped' })).toBe(false);
    expect(runs('publish-plugins', { 'sign-plugin': 'failure' })).toBe(false);
  });

  test('publish 等插件发完：发插件失败就不发软件；跳过（没插件要发、不发布）照发（一审 S4）', () => {
    expect(runs('publish', { 'publish-plugins': 'failure' })).toBe(false);
    expect(runs('publish', { 'publish-plugins': 'cancelled' })).toBe(false);
    expect(runs('publish', { 'publish-plugins': 'skipped' })).toBe(true);
  });

  test('别的插件签名挂了（sign-plugin 失败）：seeds 照样跑，由它看种子插件有没有签名产物', () => {
    expect(runs('seeds', { 'sign-plugin': 'failure' })).toBe(true);
  });

  // 有意只等跑完、不看成败的上游：seeds 自己看种子插件有没有签名产物；index 不因插件挂了挡住软件的总清单（上面 index 那条）
  const WAITS_ONLY: Readonly<Record<string, readonly string[]>> = {
    seeds: ['sign-plugin'],
    index: ['build-plugin', 'sign-plugin', 'publish-plugins'],
  };

  test('写了 !cancelled() 的 job，每个直接上游的结果都写进了条件（有意只等跑完的除外）', () => {
    for (const [name, current] of Object.entries(workflow.jobs)) {
      const condition = current.if ?? '';
      if (!condition.includes('!cancelled()')) {
        continue;
      }
      const needs = typeof current.needs === 'string' ? [current.needs] : (current.needs ?? []);
      const unchecked = needs.filter(
        (upstream) =>
          !condition.includes(`needs.${upstream}.result`) &&
          !(WAITS_ONLY[name] ?? []).includes(upstream),
      );
      expect({ name, unchecked }).toEqual({ name, unchecked: [] });
    }
  });
});
