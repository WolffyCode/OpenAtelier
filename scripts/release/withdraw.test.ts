/**
 * 钉住撤回工作流 `.github/workflows/withdraw.yml` 的结构（需求 0228）：只能手动触发、按 job 给的权限、记号在并发组外、
 * 重算跟发布共用 openatelier-index、机密只挂在签名那一步、跑完补一次发布。
 */
import { describe, expect, test } from 'vitest';
import { PIPELINE_ENV } from './pipeline-environment.ts';
import { PUBLISH_ENVIRONMENT, SIGNING_SECRETS } from './signing-keys.ts';
import { readWorkflow } from './testing/workflow-file.ts';

const { workflow, job, checkoutOf, stepNamed, secretUses, unpinnedActions } =
  readWorkflow('withdraw.yml');

describe('触发和权限', () => {
  test('只能手动触发，输入 tag、原因、撤回的撤回', () => {
    expect(workflow.on).toEqual({
      workflow_dispatch: {
        inputs: {
          tag: expect.objectContaining({ type: 'string', required: true }),
          reason: expect.objectContaining({ type: 'string', required: false }),
          undo: expect.objectContaining({ type: 'boolean', default: false }),
        },
      },
    });
  });

  test('顶层不给权限；记号、重算能写内容，补发只能触发工作流', () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual(['mark', 'index', 'republish']);
    expect(job('mark').permissions).toEqual({ contents: 'write' });
    expect(job('index').permissions).toEqual({ contents: 'write' });
    expect(job('republish').permissions).toEqual({ actions: 'write' });
  });

  test('只有重算进 publish 环境；先记号、再重算、再补发', () => {
    expect(job('mark').environment).toBeUndefined();
    expect(job('index').environment).toBe(PUBLISH_ENVIRONMENT);
    expect(job('republish').environment).toBeUndefined();
    expect(job('index').needs).toBe('mark');
    expect(job('republish').needs).toBe('index');
    // 关掉开关以后对后面的 job 点「Re-run failed jobs」也发不出去
    const gate = "github.ref == 'refs/heads/beta' && vars.OA_PUBLISH_ENABLED == 'true'";
    expect(job('mark').if).toBe("github.ref == 'refs/heads/beta'");
    expect(job('index').if).toBe(gate);
    expect(job('republish').if).toBe(gate);
  });

  test('记号在并发组外；重算跟发布共用 openatelier-index，不取消在跑的；整个工作流不进 publish-beta', () => {
    expect(workflow.concurrency).toBeUndefined();
    expect(job('mark').concurrency).toBeUndefined();
    expect(job('republish').concurrency).toBeUndefined();
    expect(job('index').concurrency).toEqual({
      group: 'openatelier-index',
      'cancel-in-progress': false,
    });
  });

  test('checkout 不留令牌、要完整的 tag；action 钉提交号；拿机密的 job 不用缓存', () => {
    for (const name of ['mark', 'index']) {
      expect({ name, with: checkoutOf(name).with }).toEqual({
        name,
        with: { 'fetch-depth': 0, 'persist-credentials': false },
      });
    }
    expect(job('republish').steps.some((step) => step.uses?.startsWith('actions/checkout@'))).toBe(
      false,
    );
    expect(unpinnedActions()).toEqual([]);
    expect(job('index').steps.some((step) => step.with?.cache !== undefined)).toBe(false);
  });
});

describe('每一步', () => {
  test('清单私钥只挂在签总清单那一步', () => {
    expect(secretUses()).toEqual([`index「签总清单」：${SIGNING_SECRETS.indexKey}`]);
  });

  test('打记号：输入经环境变量交给脚本，不拼进命令；发布开关交给脚本核', () => {
    const mark = stepNamed('mark', '打记号');
    expect(mark.run).not.toContain('${{');
    expect(mark.env).toEqual({
      GH_TOKEN: '${{ github.token }}',
      [PIPELINE_ENV.publishEnabled]: '${{ vars.OA_PUBLISH_ENABLED }}',
      TAG: '${{ inputs.tag }}',
      REASON: '${{ inputs.reason }}',
      UNDO: '${{ inputs.undo }}',
    });
    // 写成 --选项=值：原因、tag 以「-」开头也不会被当成选项
    expect(mark.run).toContain('pnpm release:withdraw --tag="$TAG" --undo');
    expect(mark.run).toContain('pnpm release:withdraw --tag="$TAG" --reason="$REASON"');
  });

  test('重算跟发布流水线的 index 是同一段脚本：重算、签名、发布', () => {
    const runs = job('index')
      .steps.map((step) => step.run)
      .filter((run) => run !== undefined);
    expect(runs).toEqual([
      'pnpm install --frozen-lockfile',
      'pnpm release:build-index --dir "$RUNNER_TEMP/index"',
      'pnpm release:sign-index --dir "$RUNNER_TEMP/index"',
      'pnpm release:publish-index --dir "$RUNNER_TEMP/index"',
    ]);
  });

  test('补发：在 beta 上触发一次 publish-beta', () => {
    expect(stepNamed('republish', '补触发一次发布').run).toBe(
      'gh workflow run publish-beta.yml --ref beta --repo "$GITHUB_REPOSITORY"',
    );
  });
});
