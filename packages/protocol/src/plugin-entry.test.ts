import { describe, expect, test } from 'vitest';
import { pluginFileOf, type PluginEntryFile } from './plugin-entry.ts';

function fileNamed(name: string): PluginEntryFile {
  return { name, size: 1, sha256: 'sha', fingerprint: 'fp' };
}

const ANY = fileNamed('any.oaplugin');
const DARWIN = fileNamed('darwin-arm64.oaplugin');

describe('这台主机该取条目里的哪个文件（需求 0241，设计第 9.1 节）', () => {
  test('自己的平台和 any 都有：取自己平台的', () => {
    expect(pluginFileOf({ files: { any: ANY, 'darwin-arm64': DARWIN } }, 'darwin-arm64')).toBe(
      DARWIN,
    );
  });

  test('没有自己的平台：取 any', () => {
    expect(pluginFileOf({ files: { any: ANY, 'darwin-arm64': DARWIN } }, 'linux-x64')).toBe(ANY);
  });

  test('别的平台才有：没有能取的', () => {
    expect(pluginFileOf({ files: { 'darwin-arm64': DARWIN } }, 'linux-x64')).toBeUndefined();
  });
});
