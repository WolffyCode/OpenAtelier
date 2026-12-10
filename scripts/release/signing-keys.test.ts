import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  checkSigningKeys,
  createSigningKeys,
  formatSigningConfig,
  indexKeyIdOf,
  KEY_FILES,
  readSigningConfig,
  SIGNING_CONFIG_FILE,
  type SigningConfig,
} from './signing-keys.ts';

const PRIVATE_FILE_MODE = 0o600;
const PERMISSION_BITS = 0o777;
const NOW = new Date('2026-12-10T00:00:00Z');
const NINETEEN_YEARS_LATER = new Date('2045-12-10T00:00:00Z');
const SHA1_HEX = /^[0-9A-F]{40}$/;
/** 两张 RSA 3072 证书现生成要几秒，机器忙的时候更久。 */
const KEY_GENERATION_TIMEOUT_MS = 60_000;

const temporaryDirectories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-keys-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

function failedItems(config: SigningConfig, directory: string, now: Date): string[] {
  return checkSigningKeys(directory, config, now)
    .filter((check) => !check.isPassed)
    .map((check) => `${check.role} ${check.item}`);
}

let keysDirectory: string;
let config: SigningConfig;

beforeAll(() => {
  keysDirectory = newDirectory();
  config = createSigningKeys(keysDirectory);
}, KEY_GENERATION_TIMEOUT_MS);

afterAll(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('生成钥匙', () => {
  test('现用、备用各一张证书和一把 Ed25519，公开部分写进映像里的 signing.json', () => {
    expect(config.certificates.map((entry) => entry.role)).toEqual(['current', 'backup']);
    expect(config.indexKeys.map((entry) => entry.role)).toEqual(['current', 'backup']);
    for (const entry of config.certificates) {
      expect(entry.sha1).toMatch(SHA1_HEX);
    }
    expect(config.certificates[0]?.sha1).not.toBe(config.certificates[1]?.sha1);
    expect(readFileSync(join(keysDirectory, SIGNING_CONFIG_FILE), 'utf8')).toBe(
      formatSigningConfig(config),
    );
  });

  test('私钥和口令文件只有自己能读', () => {
    for (const role of ['current', 'backup']) {
      for (const file of Object.values(KEY_FILES)) {
        expect(statSync(join(keysDirectory, role, file)).mode & PERMISSION_BITS).toBe(
          PRIVATE_FILE_MODE,
        );
      }
    }
  });

  test('目录不是空的就不生成，不覆盖已有的钥匙', () => {
    const directory = newDirectory();
    writeFileSync(join(directory, 'old.txt'), '');
    expect(() => createSigningKeys(directory)).toThrow('不是空的');
  });

  test('目录在 Git 仓库里就不生成', () => {
    const repository = newDirectory();
    execFileSync('git', ['init', '--quiet', repository]);
    const directory = join(repository, 'keys');
    mkdirSync(directory);
    expect(() => createSigningKeys(directory)).toThrow('Git 仓库');
  });
});

describe('核备份', () => {
  test('刚生成的备份全部通过', () => {
    expect(failedItems(config, keysDirectory, NOW)).toEqual([]);
  });

  test('仓库里的证书指纹跟映像对不上就报出是哪一张', () => {
    const tampered: SigningConfig = {
      ...config,
      certificates: config.certificates.map((entry) =>
        entry.role === 'backup' ? { ...entry, sha1: '0'.repeat(40) } : entry,
      ),
    };
    expect(failedItems(tampered, keysDirectory, NOW)).toEqual([
      'backup 证书指纹跟 signing.json 一样',
    ]);
  });

  test('现用、备用的 Ed25519 公钥写反了就报出来', () => {
    const [current, backup] = config.indexKeys;
    if (current === undefined || backup === undefined) {
      throw new Error('生成的钥匙少了');
    }
    const swapped: SigningConfig = {
      ...config,
      indexKeys: [
        { ...current, publicKey: backup.publicKey },
        { ...backup, publicKey: current.publicKey },
      ],
    };
    expect(failedItems(swapped, keysDirectory, NOW)).toEqual([
      'current Ed25519 公钥跟 signing.json 一样',
      'current Ed25519 钥匙编号对得上',
      'current 用私钥签、用 signing.json 的公钥核得过',
      'backup Ed25519 公钥跟 signing.json 一样',
      'backup Ed25519 钥匙编号对得上',
      'backup 用私钥签、用 signing.json 的公钥核得过',
    ]);
  });

  test('p12 口令不对就报打不开', () => {
    const directory = newDirectory();
    execFileSync('cp', [
      '-R',
      join(keysDirectory, 'current'),
      join(keysDirectory, 'backup'),
      directory,
    ]);
    writeFileSync(join(directory, 'current', KEY_FILES.p12Password), 'wrong');
    expect(failedItems(config, directory, NOW)).toEqual(['current p12 能用口令打开']);
  });

  test('证书快过期时提醒', () => {
    expect(failedItems(config, keysDirectory, NINETEEN_YEARS_LATER)).toEqual([
      'current 证书还有 730 天以上才过期',
      'backup 证书还有 730 天以上才过期',
    ]);
  });
});

describe('signing.json', () => {
  test('钥匙编号是公钥原始字节 sha256 的前 16 位', () => {
    const allZeroKey = Buffer.alloc(32).toString('base64');
    expect(indexKeyIdOf(allZeroKey)).toBe('ed25519:66687aadf862bd77');
  });

  test('读回来跟写进去的一样', () => {
    expect(readSigningConfig(join(keysDirectory, SIGNING_CONFIG_FILE))).toEqual(config);
  });

  test('没有这个文件时告诉你先生成钥匙', () => {
    expect(() => readSigningConfig(join(newDirectory(), SIGNING_CONFIG_FILE))).toThrow(
      '先照 docs/releasing.md 生成钥匙',
    );
  });

  test('格式号不认识就读不了', () => {
    const path = join(newDirectory(), SIGNING_CONFIG_FILE);
    writeFileSync(path, JSON.stringify({ ...config, format: 2 }));
    expect(() => readSigningConfig(path)).toThrow('格式不对');
  });

  test('少了备用那一份就读不了', () => {
    const path = join(newDirectory(), SIGNING_CONFIG_FILE);
    writeFileSync(path, JSON.stringify({ ...config, indexKeys: config.indexKeys.slice(0, 1) }));
    expect(() => readSigningConfig(path)).toThrow('各一份');
  });
});
