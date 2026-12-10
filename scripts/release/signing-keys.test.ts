import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  checkSigningKeys,
  createSigningKeys,
  formatSigningConfig,
  indexKeyIdOf,
  KEY_FILES,
  keyDirectory,
  readSigningConfig,
  rotateSigningKeys,
  SIGNING_CONFIG_FILE,
  type SigningConfig,
} from './signing-keys.ts';

const OPENSSL = '/usr/bin/openssl';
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

/** 拷一份刚生成的钥匙来改坏，不动原来那份。 */
function copyOfKeys(): string {
  const directory = newDirectory();
  cpSync(keysDirectory, directory, { recursive: true });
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

  test('按种类分目录放，私钥和口令文件只有自己能读，生成证书的临时文件不留', () => {
    expect(readdirSync(keysDirectory).toSorted()).toEqual([
      'certificates',
      'index-keys',
      SIGNING_CONFIG_FILE,
    ]);
    for (const role of ['current', 'backup'] as const) {
      const certificates = keyDirectory(keysDirectory, 'certificates', role);
      const indexKeys = keyDirectory(keysDirectory, 'index-keys', role);
      expect(readdirSync(certificates).toSorted()).toEqual([KEY_FILES.p12Password, KEY_FILES.p12]);
      expect(readdirSync(indexKeys)).toEqual([KEY_FILES.indexPrivateKey]);
      for (const path of [
        join(certificates, KEY_FILES.p12),
        join(certificates, KEY_FILES.p12Password),
        join(indexKeys, KEY_FILES.indexPrivateKey),
      ]) {
        expect(statSync(path).mode & PERMISSION_BITS).toBe(PRIVATE_FILE_MODE);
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
    const directory = copyOfKeys();
    writeFileSync(
      join(keyDirectory(directory, 'certificates', 'current'), KEY_FILES.p12Password),
      'wrong',
    );
    expect(failedItems(config, directory, NOW)).toEqual([
      'current p12 能用口令打开，证书和私钥都在',
    ]);
  });

  test('缺了文件记成没过的项，不中断，其余照核', () => {
    const directory = copyOfKeys();
    rmSync(join(keyDirectory(directory, 'certificates', 'backup'), KEY_FILES.p12));
    rmSync(join(keyDirectory(directory, 'index-keys', 'current'), KEY_FILES.indexPrivateKey));
    expect(failedItems(config, directory, NOW)).toEqual([
      'current Ed25519 私钥能读',
      'backup p12 能用口令打开，证书和私钥都在',
    ]);
  });

  test('p12 里只有证书、没有私钥也记成没过', () => {
    const directory = copyOfKeys();
    const certificates = keyDirectory(directory, 'certificates', 'current');
    const p12 = join(certificates, KEY_FILES.p12);
    const password = `file:${join(certificates, KEY_FILES.p12Password)}`;
    const certificatePem = join(directory, 'cert.pem');
    execFileSync(
      OPENSSL,
      ['pkcs12', '-in', p12, '-passin', password, '-nokeys', '-out', certificatePem],
      { stdio: 'pipe' },
    );
    execFileSync(
      OPENSSL,
      ['pkcs12', '-export', '-nokeys', '-in', certificatePem, '-passout', password, '-out', p12],
      { stdio: 'pipe' },
    );
    expect(failedItems(config, directory, NOW)).toEqual([
      'current p12 能用口令打开，证书和私钥都在',
    ]);
  });

  test('Ed25519 私钥文件坏了记成没过', () => {
    const directory = copyOfKeys();
    writeFileSync(
      join(keyDirectory(directory, 'index-keys', 'backup'), KEY_FILES.indexPrivateKey),
      '-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----\n',
    );
    expect(failedItems(config, directory, NOW)).toEqual(['backup Ed25519 私钥能读']);
  });

  test('证书快过期时提醒', () => {
    expect(failedItems(config, keysDirectory, NINETEEN_YEARS_LATER)).toEqual([
      'current 证书还有 730 天以上才过期',
      'backup 证书还有 730 天以上才过期',
    ]);
  });
});

describe('换钥匙', () => {
  test('换清单钥匙：备用接班当现用、新生成一把备用，证书原样不动，换完的映像能通过核对', () => {
    const rotatedDirectory = newDirectory();
    const rotated = rotateSigningKeys({
      kind: 'index-keys',
      from: keysDirectory,
      to: rotatedDirectory,
    });
    const [oldCurrent, oldBackup] = config.indexKeys;
    expect(rotated.certificates).toEqual(config.certificates);
    expect(rotated.indexKeys[0]).toEqual({ ...oldBackup, role: 'current' });
    expect(rotated.indexKeys[1]?.role).toBe('backup');
    expect(rotated.indexKeys[1]?.publicKey).not.toBe(oldCurrent?.publicKey);
    expect(rotated.indexKeys[1]?.publicKey).not.toBe(oldBackup?.publicKey);
    expect(failedItems(rotated, rotatedDirectory, NOW)).toEqual([]);
    expect(readFileSync(join(rotatedDirectory, SIGNING_CONFIG_FILE), 'utf8')).toBe(
      formatSigningConfig(rotated),
    );
  });

  test(
    '换证书：备用接班当现用、新生成一张备用，清单钥匙原样不动，换完的映像能通过核对',
    () => {
      const rotatedDirectory = newDirectory();
      const rotated = rotateSigningKeys({
        kind: 'certificates',
        from: keysDirectory,
        to: rotatedDirectory,
      });
      const [oldCurrent, oldBackup] = config.certificates;
      expect(rotated.indexKeys).toEqual(config.indexKeys);
      expect(rotated.certificates[0]).toEqual({ ...oldBackup, role: 'current' });
      expect(rotated.certificates[1]?.sha1).not.toBe(oldCurrent?.sha1);
      expect(rotated.certificates[1]?.sha1).not.toBe(oldBackup?.sha1);
      expect(failedItems(rotated, rotatedDirectory, NOW)).toEqual([]);
    },
    KEY_GENERATION_TIMEOUT_MS,
  );

  test('新映像不是空的就不换', () => {
    const directory = newDirectory();
    writeFileSync(join(directory, 'old.txt'), '');
    expect(() =>
      rotateSigningKeys({ kind: 'index-keys', from: keysDirectory, to: directory }),
    ).toThrow('不是空的');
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
