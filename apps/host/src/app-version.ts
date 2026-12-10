import { compareVersions } from '@openatelier/sdk';

/**
 * 两个完整版本号是不是同一版：比三段、通道和序号，不比 `+` 后面的提交号——同一个号、不同提交的开发 host 不该互相
 * 请退。认不出的版本号（比如老 host 记的 `0.0.0`）算不同。
 */
export function isSameRelease(running: string | null, expected: string): boolean {
  if (running === null) {
    return false;
  }
  try {
    return compareVersions(running, expected) === 0;
  } catch {
    // 版本号格式不对：是老版本的 host 记的，当成不同版，请它退出
    return false;
  }
}
