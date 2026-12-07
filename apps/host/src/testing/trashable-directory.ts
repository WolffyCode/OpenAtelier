// 文件服务契约测试里要真移进废纸篓的文件，建在废纸篓所在的卷上：跨卷时系统不让移（报 512）。
// host-core 的 fs 单测也要同样的东西（fs/fs-testing.ts），它不能依赖这边，各放一份
import { statSync } from 'node:fs';
import { mkdtemp, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** 两个路径在不在同一个卷上：设备号一样就是。 */
export function isSameVolume(first: string, second: string): boolean {
  return statSync(first).dev === statSync(second).dev;
}

/**
 * 建一个临时目录，里面的东西能真移进废纸篓；用完由调用方删掉。系统临时目录跟家目录同卷就建在系统临时目录里，
 * 不同卷（家目录在外置卷上）就建成家目录下的隐藏目录。回的是解析过的路径。
 */
export async function makeTrashableDirectory(): Promise<string> {
  const home = homedir();
  const parent = isSameVolume(home, tmpdir()) ? tmpdir() : home;
  return realpath(await mkdtemp(join(parent, '.oa-test-trash-')));
}
