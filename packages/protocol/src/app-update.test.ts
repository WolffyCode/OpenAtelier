import { describe, expect, test } from 'vitest';
import {
  appInstallResultSchema,
  appUpdateContextSchema,
  appUpdateContract,
  appUpdatePhaseSchema,
  appUpdateStateSchema,
  willClearCanvas,
} from './app-update.ts';
import { configContract } from './config.ts';
import { hostContract } from './host.ts';
import { stateContract } from './state.ts';

describe('换过去画布会不会清空（需求 0227）', () => {
  test('格式号跟现在这一版不一样才清空', () => {
    expect(willClearCanvas(3, 3)).toBe(false);
    expect(willClearCanvas(4, 3)).toBe(true);
    expect(willClearCanvas(2, 3)).toBe(true);
  });
});

describe('内核服务的全名、只给谁用、亲手点（需求 0245）', () => {
  const EVERY_KIND = ['system', 'official', 'personal'];

  test('配置、状态、host 自己的状态谁都能用；软件更新只给系统插件', () => {
    expect(
      [configContract, stateContract, hostContract].map(({ name, allow }) => [name, allow]),
    ).toEqual([
      ['openatelier.shell/config', EVERY_KIND],
      ['openatelier.shell/state', EVERY_KIND],
      ['openatelier.shell/host', EVERY_KIND],
    ]);
    expect(appUpdateContract.allow).toEqual(['system']);
  });

  test('软件更新只有下载要亲手点', () => {
    const gestureMethods = Object.entries(appUpdateContract.methods)
      .filter(([, spec]) => spec.requiresGesture === true)
      .map(([name]) => name);
    expect(gestureMethods).toEqual(['download']);
  });
});

describe('openatelier.shell/app-update 的话题（需求 0225，0227 的界面照它写）', () => {
  test('方法和话题', () => {
    expect(appUpdateContract.name).toBe('openatelier.shell/app-update');
    expect(Object.keys(appUpdateContract.methods)).toEqual([
      'check',
      'download',
      'cancelDownload',
      'retry',
      'skip',
      'dismiss',
    ]);
    expect(Object.keys(appUpdateContract.topics)).toEqual(['state']);
  });

  test('状态：host 不装，没有「安装中」；多一个「不查」和「位置不对」', () => {
    expect(appUpdatePhaseSchema.options).toEqual([
      'disabled',
      'idle',
      'checking',
      'upToDate',
      'available',
      'downloading',
      'ready',
      'failed',
      'blocked',
    ]);
  });

  test('整份状态：只有阶段和正在用的版本是必有的；带着版本失败时能重试', () => {
    expect(appUpdateStateSchema.parse({ phase: 'idle', current: '0.1.0-beta' })).toEqual({
      phase: 'idle',
      current: '0.1.0-beta',
    });
    const failed = {
      phase: 'failed',
      current: '0.1.0-beta',
      release: {
        version: '0.1.1-beta',
        size: 1024,
        publishedAt: '2026-12-10T00:00:00.000Z',
        changes: [{ version: '0.1.1-beta', title: 'feat: 新功能', commit: '1a2b3c4d' }],
        canvasFormat: 1,
      },
      problem: '安装包签名校验失败：不是同一个身份签的',
      withdrawnCurrent: { reason: '画布会丢卡片' },
    };
    expect(appUpdateStateSchema.parse(failed)).toEqual(failed);
  });

  test('位置不对：带着是哪一种，界面按它给按钮', () => {
    const blocked = {
      phase: 'blocked',
      current: '0.1.0-beta',
      problem: '先把 OpenAtelier Beta 拖进「应用程序」文件夹再更新',
      blockedBy: 'translocated',
    };
    expect(appUpdateStateSchema.parse(blocked)).toEqual(blocked);
    expect(appUpdateStateSchema.safeParse({ ...blocked, blockedBy: 'elsewhere' }).success).toBe(
      false,
    );
  });

  test('换包结果：中止、退回的一定有原因，装上了的可以没有', () => {
    const result = {
      format: 1,
      mode: 'install',
      from: '0.1.0-beta',
      to: '0.1.1-beta',
      at: '2026-12-10T00:00:00.000Z',
    };
    expect(appInstallResultSchema.safeParse({ ...result, outcome: 'installed' }).success).toBe(
      true,
    );
    for (const outcome of ['aborted', 'rolled-back']) {
      const missing = appInstallResultSchema.safeParse({ ...result, outcome });
      expect(missing.error?.issues[0]?.message).toBe('中止、退回的结果要写原因');
      expect(
        appInstallResultSchema.safeParse({ ...result, outcome, reason: '还有别的窗口开着' })
          .success,
      ).toBe(true);
    }
  });

  test('主进程交的上下文：证书指纹不是 40 位十六进制就不认', () => {
    const context = {
      indexPublicKey: 'cHVibGljLWtleQ==',
      certificateSha1: '00112233445566778899aabbccddeeff00112233',
      baseUrl: 'https://github.com',
      appBundle: 'Applications/OpenAtelier Beta.app',
      appName: 'OpenAtelier Beta',
      bundleId: 'com.wolffycode.openatelier.beta',
    };
    expect(appUpdateContextSchema.safeParse(context).success).toBe(true);
    const bad = appUpdateContextSchema.safeParse({ ...context, certificateSha1: 'AABB' });
    expect(bad.error?.issues[0]?.message).toContain('拼不出新包要满足的身份');
  });
});
