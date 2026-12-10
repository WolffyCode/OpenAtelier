import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { rawPublicKeyOf, readSignedIndex, signIndex } from './release-signing.ts';

const REPOSITORY = 'WolffyCode/OpenAtelier';

function newKey(): { privateKeyPem: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: rawPublicKeyOf(privateKey),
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

describe('签和核', () => {
  test('公钥是原始 32 字节；签名文件只有格式号和签名，用这把公钥核得过，原样给出清单', () => {
    const key = newKey();
    expect(Buffer.from(key.publicKey, 'base64')).toHaveLength(32);
    const bytes = indexBytes();
    const signatureBytes = signIndex(bytes, key.privateKeyPem);
    expect(Object.keys(JSON.parse(signatureBytes.toString('utf8')))).toEqual([
      'format',
      'signature',
    ]);
    const reading = readSignedIndex({
      indexBytes: bytes,
      signatureBytes,
      publicKey: key.publicKey,
      repository: REPOSITORY,
    });
    expect(reading).toMatchObject({ ok: true, index: { sequence: 3 } });
  });

  test.each([
    ['签名文件不是 JSON', 'not json'],
    ['签名文件格式号不认识', '{"format":2,"signature":""}'],
  ])('%s：整份不用', (_case, signature) => {
    const reading = readSignedIndex({
      indexBytes: indexBytes(),
      signatureBytes: Buffer.from(signature),
      publicKey: newKey().publicKey,
      repository: REPOSITORY,
    });
    expect(reading).toEqual({ ok: false, problem: '清单的签名文件格式不对' });
  });

  test('别的钥匙签的、清单被改过、格式不认识、仓库不对：整份不用，说出原因', () => {
    const key = newKey();
    const stranger = newKey();
    const bytes = indexBytes();
    const read = (input: { indexBytes: Buffer; signatureBytes: Buffer }) =>
      readSignedIndex({ ...input, publicKey: key.publicKey, repository: REPOSITORY });
    expect(
      read({ indexBytes: bytes, signatureBytes: signIndex(bytes, stranger.privateKeyPem) }),
    ).toEqual({
      ok: false,
      problem: '清单的签名核不过',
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
