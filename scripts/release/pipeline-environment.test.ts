import { RELEASE_REPOSITORY } from '@openatelier/protocol';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  isPublishingEnabled,
  PIPELINE_ENV,
  releaseRepository,
  takeEnvironment,
} from './pipeline-environment.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('发布流水线的运行环境', () => {
  test('只在软件认的那个仓库里跑：别的仓库（fork）、没给仓库都失败', () => {
    vi.stubEnv(PIPELINE_ENV.repository, RELEASE_REPOSITORY);
    expect(releaseRepository()).toBe(RELEASE_REPOSITORY);
    vi.stubEnv(PIPELINE_ENV.repository, 'someone/OpenAtelier');
    expect(() => releaseRepository()).toThrow(`只在 ${RELEASE_REPOSITORY} 里跑`);
    vi.stubEnv(PIPELINE_ENV.repository, '');
    expect(() => releaseRepository()).toThrow('缺环境变量');
  });

  test('私钥这类只读一次：takeEnvironment 读出来以后环境变量里就没了；没有或者是空的都失败', () => {
    vi.stubEnv('OA_TEST_SECRET', 'secret');
    expect(takeEnvironment('OA_TEST_SECRET')).toBe('secret');
    expect('OA_TEST_SECRET' in process.env).toBe(false);
    expect(() => takeEnvironment('OA_TEST_SECRET')).toThrow('缺环境变量');
    vi.stubEnv('OA_TEST_SECRET', '');
    expect(() => takeEnvironment('OA_TEST_SECRET')).toThrow('缺环境变量');
  });

  test.each([
    ['true', '', true],
    ['true', 'false', true],
    ['true', 'true', false],
    ['false', '', false],
    ['', '', false],
    ['TRUE', '', false],
  ])('开关 %j、dry-run %j：发布 %s', (enabled, dryRun, expected) => {
    vi.stubEnv(PIPELINE_ENV.publishEnabled, enabled);
    vi.stubEnv(PIPELINE_ENV.dryRun, dryRun);
    expect(isPublishingEnabled()).toBe(expected);
  });
});
