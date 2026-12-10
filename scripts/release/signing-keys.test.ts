import { execFileSync } from 'node:child_process';
import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
  X509Certificate,
} from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  createSigningKeys,
  formatSigningConfig,
  type GeneratedKeys,
  generateSigningKeys,
  type PublishSecrets,
  readSigningConfig,
  SIGNING_CONFIG_FILE,
  SIGNING_SECRETS,
  type SigningSecretName,
} from './signing-keys.ts';

const OPENSSL = '/usr/bin/openssl';
const SHA1_HEX = /^[0-9A-F]{40}$/;
const CODE_SIGNING_USAGE = '1.3.6.1.5.5.7.3.3';
const ED25519_RAW_KEY_BYTES = 32;
const NINETEEN_YEARS_MS = 19 * 365 * 86_400_000;
/** RSA 3072 现生成要几秒，机器忙的时候更久。 */
const KEY_GENERATION_TIMEOUT_MS = 60_000;

const directories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-keys-test-'));
  directories.push(directory);
  return directory;
}

/** 用口令打开 p12（经标准输入、环境变量，不落盘），给出里面的 PEM。 */
function openP12(keys: GeneratedKeys): string {
  return execFileSync(
    OPENSSL,
    ['pkcs12', '-in', '/dev/stdin', '-passin', 'env:P12_PASSWORD', '-nodes'],
    {
      input: Buffer.from(keys.secrets[SIGNING_SECRETS.p12], 'base64'),
      env: { ...process.env, P12_PASSWORD: keys.secrets[SIGNING_SECRETS.p12Password] },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  ).toString();
}

/** 假的 publish 环境：一开始有 `existingNames` 这几个机密，写进去的名字记在 `written` 里。 */
function fakeSecrets(existingNames: readonly string[] = []): PublishSecrets & {
  written: SigningSecretName[];
} {
  const written: SigningSecretName[] = [];
  return {
    written,
    listNames: () => existingNames,
    set: (name) => {
      written.push(name);
    },
  };
}

function pemBlock(pem: string, label: string): string {
  const begin = pem.indexOf(`-----BEGIN ${label}-----`);
  const end = `-----END ${label}-----`;
  return pem.slice(begin, pem.indexOf(end) + end.length);
}

let keys: GeneratedKeys;

beforeAll(() => {
  keys = generateSigningKeys();
}, KEY_GENERATION_TIMEOUT_MS);

afterAll(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('生成一套钥匙', () => {
  test('p12 用给的口令打得开，里面的证书就是 signing.json 的指纹、能签代码、20 年，私钥跟它配对', () => {
    const pem = openP12(keys);
    const certificate = new X509Certificate(pemBlock(pem, 'CERTIFICATE'));
    expect(keys.config.certificateSha1).toMatch(SHA1_HEX);
    expect(certificate.fingerprint.replaceAll(':', '')).toBe(keys.config.certificateSha1);
    expect(certificate.keyUsage).toContain(CODE_SIGNING_USAGE);
    expect(new Date(certificate.validTo).getTime() - Date.now()).toBeGreaterThan(NINETEEN_YEARS_MS);
    const privateKey = createPrivateKey(pemBlock(pem, 'PRIVATE KEY'));
    expect(
      createPublicKey(privateKey)
        .export({ type: 'spki', format: 'der' })
        .equals(certificate.publicKey.export({ type: 'spki', format: 'der' })),
    ).toBe(true);
  });

  test('清单私钥签的，用 signing.json 的公钥（原始 32 字节）核得过', () => {
    const publicKey = Buffer.from(keys.config.indexPublicKey, 'base64');
    expect(publicKey).toHaveLength(ED25519_RAW_KEY_BYTES);
    const sample = randomBytes(ED25519_RAW_KEY_BYTES);
    const signature = sign(null, sample, createPrivateKey(keys.secrets[SIGNING_SECRETS.indexKey]));
    const verifier = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.toString('base64url') },
      format: 'jwk',
    });
    expect(verify(null, sample, verifier, signature)).toBe(true);
  });

  test(
    '每次生成的都不一样',
    () => {
      const other = generateSigningKeys();
      expect(other.config.certificateSha1).not.toBe(keys.config.certificateSha1);
      expect(other.config.indexPublicKey).not.toBe(keys.config.indexPublicKey);
    },
    KEY_GENERATION_TIMEOUT_MS,
  );
});

describe('写进 GitHub 和 signing.json', () => {
  test(
    '三个机密都交出去了才写 signing.json，写的就是公开的那部分',
    () => {
      const configPath = join(newDirectory(), SIGNING_CONFIG_FILE);
      const written: SigningSecretName[] = [];
      const config = createSigningKeys(configPath, {
        // 别的机密不挡
        listNames: () => ['SOMETHING_ELSE'],
        set: (name) => {
          expect(existsSync(configPath)).toBe(false);
          written.push(name);
        },
      });
      expect(written).toEqual([
        'OA_MAC_SIGNING_P12',
        'OA_MAC_SIGNING_P12_PASSWORD',
        'OA_INDEX_SIGNING_KEY',
      ]);
      expect(readFileSync(configPath, 'utf8')).toBe(formatSigningConfig(config));
      expect(Object.keys(config)).toEqual(['format', 'certificateSha1', 'indexPublicKey']);
    },
    KEY_GENERATION_TIMEOUT_MS,
  );

  test(
    '写机密失败：signing.json 不写，重跑会整套重新生成',
    () => {
      const configPath = join(newDirectory(), SIGNING_CONFIG_FILE);
      expect(() =>
        createSigningKeys(configPath, {
          listNames: () => [],
          set: () => {
            throw new Error('gh 没登录');
          },
        }),
      ).toThrow('gh 没登录');
      expect(existsSync(configPath)).toBe(false);
    },
    KEY_GENERATION_TIMEOUT_MS,
  );

  test('已经有 signing.json 就拒绝，什么都不交给 GitHub', () => {
    const configPath = join(newDirectory(), SIGNING_CONFIG_FILE);
    writeFileSync(configPath, formatSigningConfig(keys.config));
    const secrets = fakeSecrets();
    expect(() => createSigningKeys(configPath, secrets)).toThrow('换了一个应用');
    expect(secrets.written).toEqual([]);
  });

  test('GitHub 上已经有就拒绝：不生成、不写，报错里给出删掉它的命令', () => {
    const configPath = join(newDirectory(), SIGNING_CONFIG_FILE);
    const secrets = fakeSecrets(['OTHER', SIGNING_SECRETS.indexKey]);
    expect(() => createSigningKeys(configPath, secrets)).toThrow(
      'gh secret delete OA_INDEX_SIGNING_KEY --env publish --repo WolffyCode/OpenAtelier',
    );
    expect(secrets.written).toEqual([]);
    expect(existsSync(configPath)).toBe(false);
  });
});

describe('signing.json', () => {
  test('读回来跟写进去的一样', () => {
    const path = join(newDirectory(), SIGNING_CONFIG_FILE);
    writeFileSync(path, formatSigningConfig(keys.config));
    expect(readSigningConfig(path)).toEqual(keys.config);
  });

  test('没有这个文件时告诉你先生成钥匙', () => {
    expect(() => readSigningConfig(join(newDirectory(), SIGNING_CONFIG_FILE))).toThrow(
      '先照 docs/releasing.md 生成钥匙',
    );
  });

  test.each([
    ['格式号不认识', () => ({ ...keys.config, format: 2 })],
    ['少了清单公钥', () => ({ format: 1, certificateSha1: keys.config.certificateSha1 })],
  ])('%s：读不了', (_case, content) => {
    const path = join(newDirectory(), SIGNING_CONFIG_FILE);
    writeFileSync(path, JSON.stringify(content()));
    expect(() => readSigningConfig(path)).toThrow('格式不对');
  });
});
