import { describe, expect, test } from 'vitest';
import { formatLaunchLine, parseLaunchLine, type LaunchLine } from './launch-lines.ts';

describe('host 告诉拉起方的那一行', () => {
  test('READY、RUNNING 写出来再读回来一样；RUNNING 的版本、端口、hostId 可以是 null', () => {
    const lines: LaunchLine[] = [
      { kind: 'ready', hostId: 'host_x', port: 4321 },
      {
        kind: 'running',
        pid: 42,
        version: '1.0.0',
        isSafeMode: true,
        port: 4321,
        hostId: 'host_x',
      },
      { kind: 'running', pid: 42, version: null, isSafeMode: null, port: null, hostId: null },
    ];
    for (const line of lines) {
      const text = formatLaunchLine(line);
      expect(text.endsWith('\n')).toBe(true);
      expect(parseLaunchLine(text.trimEnd())).toEqual(line);
    }
  });

  test('别的行不认；是这两种但内容不对时报错', () => {
    expect(parseLaunchLine('starting…')).toBeUndefined();
    expect(() => parseLaunchLine('READY {"port":"x"}')).toThrow('READY');
    expect(() => parseLaunchLine('RUNNING {"pid":1,"version":2}')).toThrow('RUNNING');
    expect(() => parseLaunchLine('READY 1')).toThrow('格式不对');
  });
});
