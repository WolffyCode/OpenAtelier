import { describe, expect, test } from 'vitest';
import {
  chooseListenAddress,
  connectionTarget,
  fitsUnixSocket,
  listenSetting,
} from './listen-address.ts';

describe('监听地址', () => {
  test('socket 路径按字节数算，103 字节放得下，104 字节放不下', () => {
    expect(fitsUnixSocket(`/${'a'.repeat(102)}`)).toBe(true);
    expect(fitsUnixSocket(`/${'a'.repeat(103)}`)).toBe(false);
    expect(fitsUnixSocket(`/${'字'.repeat(34)}`)).toBe(true);
    expect(fitsUnixSocket(`/${'字'.repeat(35)}`)).toBe(false);
  });

  test('目录不深时用引擎目录里的 engine.sock', async () => {
    const address = await chooseListenAddress('/tmp/oa/engine');
    expect(address).toEqual({ kind: 'unix', socketPath: '/tmp/oa/engine/engine.sock' });
    expect(listenSetting(address)).toBe('/tmp/oa/engine/engine.sock');
    expect(connectionTarget(address)).toBe('unix:///tmp/oa/engine/engine.sock');
  });

  test('目录太深时退回本机回环地址上的空闲端口', async () => {
    const address = await chooseListenAddress(`/tmp/${'deep/'.repeat(30)}engine`);
    if (address.kind !== 'tcp') {
      throw new Error('应该退回 TCP');
    }
    expect(address.host).toBe('127.0.0.1');
    expect(address.port).toBeGreaterThan(0);
    expect(listenSetting(address)).toBe(`127.0.0.1:${address.port}`);
    expect(connectionTarget(address)).toBe(`tcp://127.0.0.1:${address.port}`);
  });
});
