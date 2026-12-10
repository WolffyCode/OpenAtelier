import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  indexKeyIdOf,
  rawPublicKeyOf,
  readSignedIndex,
  signIndex,
  type TrustedIndexKey,
} from './release-signing.ts';

const REPOSITORY = 'WolffyCode/OpenAtelier';

function newKey(): { privateKeyPem: string; trusted: TrustedIndexKey } {
  const { privateKey } = generateKeyPairSync('ed25519');
  const publicKey = rawPublicKeyOf(privateKey);
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    trusted: { keyId: indexKeyIdOf(publicKey), publicKey },
  };
}

function indexBytes(overrides: Record<string, unknown> = {}): Buffer {
  const index = {
    format: 1,
    sequence: 3,
    generatedAt: '2026-12-10T00:00:00.000Z',
    repository: REPOSITORY,
    app: { beta: null, release: null },
    plugins: {},
    withdrawn: { app: [], plugins: {} },
    ...overrides,
  };
  return Buffer.from(JSON.stringify(index, null, 2));
}

describe('钥匙编号', () => {
  test('是公钥原始 32 字节 sha256 的前 16 位十六进制', () => {
    const allZeroKey = Buffer.alloc(32).toString('base64');
    expect(indexKeyIdOf(allZeroKey)).toBe('ed25519:66687aadf862bd77');
  });
});

describe('签和核', () => {
  test('签出来的签名文件带钥匙编号，用对应的公钥核得过，原样给出清单', () => {
    const key = newKey();
    const bytes = indexBytes();
    const signatureBytes = signIndex(bytes, key.privateKeyPem);
    expect(JSON.parse(signatureBytes.toString('utf8'))).toMatchObject({
      format: 1,
      keyId: key.trusted.keyId,
    });
    const reading = readSignedIndex({
      indexBytes: bytes,
      signatureBytes,
      trustedKeys: [key.trusted],
      repository: REPOSITORY,
    });
    expect(reading).toMatchObject({ ok: true, index: { sequence: 3 } });
  });

  test('认现用、备用两把：用哪一把签的都认', () => {
    const current = newKey();
    const backup = newKey();
    const bytes = indexBytes();
    const reading = readSignedIndex({
      indexBytes: bytes,
      signatureBytes: signIndex(bytes, backup.privateKeyPem),
      trustedKeys: [current.trusted, backup.trusted],
      repository: REPOSITORY,
    });
    expect(reading.ok).toBe(true);
  });

  test.each([
    ['签名文件不是 JSON', () => Buffer.from('not json'), '清单的签名文件格式不对'],
    [
      '签名文件格式号不认识',
      () => Buffer.from('{"format":2,"keyId":"x","signature":""}'),
      '清单的签名文件格式不对',
    ],
  ])('%s：整份不用', (_case, signature, problem) => {
    const key = newKey();
    const reading = readSignedIndex({
      indexBytes: indexBytes(),
      signatureBytes: signature(),
      trustedKeys: [key.trusted],
      repository: REPOSITORY,
    });
    expect(reading).toEqual({ ok: false, problem });
  });

  test('不认识的钥匙签的、清单被改过、格式不认识、仓库不对：整份不用，说出原因', () => {
    const key = newKey();
    const stranger = newKey();
    const bytes = indexBytes();
    const read = (input: { indexBytes: Buffer; signatureBytes: Buffer }) =>
      readSignedIndex({ ...input, trustedKeys: [key.trusted], repository: REPOSITORY });
    expect(
      read({ indexBytes: bytes, signatureBytes: signIndex(bytes, stranger.privateKeyPem) }),
    ).toEqual({
      ok: false,
      problem: `清单是用不认识的钥匙（${stranger.trusted.keyId}）签的`,
    });
    const tampered = indexBytes({ sequence: 4 });
    expect(
      read({ indexBytes: tampered, signatureBytes: signIndex(bytes, key.privateKeyPem) }),
    ).toEqual({
      ok: false,
      problem: '清单的签名核不过',
    });
    const badFormat = indexBytes({ format: 2 });
    expect(
      read({ indexBytes: badFormat, signatureBytes: signIndex(badFormat, key.privateKeyPem) }),
    ).toEqual({
      ok: false,
      problem: '清单的格式不认识',
    });
    const otherRepository = indexBytes({ repository: 'someone/else' });
    expect(
      read({
        indexBytes: otherRepository,
        signatureBytes: signIndex(otherRepository, key.privateKeyPem),
      }),
    ).toEqual({ ok: false, problem: `清单写的仓库是 someone/else，不是 ${REPOSITORY}` });
  });
});
