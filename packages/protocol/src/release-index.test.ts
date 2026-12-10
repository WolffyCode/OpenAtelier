import { describe, expect, test } from 'vitest';
import { releaseFileSchema } from './release-index.ts';

const SHA256 = 'a'.repeat(64);

describe('总清单里的附件（需求 0225）', () => {
  test('流水线打的文件名照收', () => {
    for (const name of [
      'OpenAtelier-0.3.1-beta-darwin-arm64.zip',
      'app-entry.json',
      'index.json.sig',
    ]) {
      expect(releaseFileSchema.safeParse({ name, size: 1, sha256: SHA256 }).success).toBe(true);
    }
  });

  test.each(['../x.zip', 'a/b.zip', '/tmp/x.zip', '.hidden.zip', 'a b.zip', 'a\\b.zip', ''])(
    '文件名 %j 不收：读的一方要把它拼进本机路径',
    (name) => {
      const parsed = releaseFileSchema.safeParse({ name, size: 1, sha256: SHA256 });
      expect(parsed.success).toBe(false);
    },
  );
});
