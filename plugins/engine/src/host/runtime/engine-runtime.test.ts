import { describe, expect, test } from 'vitest';
import {
  checkEngineVersion,
  EngineVersionMismatchError,
  restartDelayMs,
} from './engine-runtime.ts';

describe('重启退避', () => {
  test('1、2、4、8、16 秒，之后一直是 30 秒', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 20].map(restartDelayMs);
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  });
});

describe('版本核对', () => {
  test('握手报的版本跟装好的一致才接', () => {
    expect(() => checkEngineVersion('1.2.3', '1.2.3')).not.toThrow();
  });

  test('对不上、或者没报版本，都抛 EngineVersionMismatchError，写明两边的版本', () => {
    expect(() => checkEngineVersion('1.2.2', '1.2.3')).toThrow(EngineVersionMismatchError);
    expect(() => checkEngineVersion('1.2.2', '1.2.3')).toThrow(/1\.2\.2.*1\.2\.3/);
    expect(() => checkEngineVersion(undefined, '1.2.3')).toThrow(EngineVersionMismatchError);
  });
});
