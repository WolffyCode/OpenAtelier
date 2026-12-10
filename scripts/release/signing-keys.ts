/**
 * 发版用的钥匙：两张自签名代码签名证书（现用、备用）和两把签总清单的 Ed25519 钥匙（现用、备用）。
 * 私钥只放在维护者的加密磁盘映像里；公开的部分（证书指纹、Ed25519 公钥和钥匙编号）写进仓库的
 * `scripts/release/signing.json`，签名脚本拼 DR、软件核总清单都从那里读。
 *
 * 证书用系统自带的 `/usr/bin/openssl` 生成（不依赖另装的 OpenSSL）；它导出的 p12 签名工具 rcodesign 直接认。
 * 钥匙不进任何钥匙串、不加信任：签名时 rcodesign 直接读 p12。
 */
import { execFileSync } from 'node:child_process';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  X509Certificate,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OPENSSL = '/usr/bin/openssl';
const SIGNING_CONFIG_FORMAT = 1;
const KEY_ROLES = ['current', 'backup'] as const;
type KeyRole = (typeof KEY_ROLES)[number];

const CERTIFICATE_NAMES: Readonly<Record<KeyRole, string>> = {
  current: 'OpenAtelier Signing',
  backup: 'OpenAtelier Signing Backup',
};
/** 20 年：证书过期就等于换了身份，用户要重新授权，所以一次给足。 */
const CERTIFICATE_DAYS = 7300;
const RSA_BITS = 3072;
const P12_PASSWORD_BYTES = 24;
/** 演练时随手签一段多长的随机字节。 */
const SIGNATURE_SAMPLE_BYTES = 32;
/** 钥匙编号取公钥 sha256 的前几位十六进制，总清单和插件包的签名文件里都写它。 */
const KEY_ID_HEX_LENGTH = 16;
const ED25519_RAW_KEY_BYTES = 32;
/** Ed25519 公钥 SPKI 编码的固定前缀（RFC 8410），后面接原始 32 字节。 */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const CODE_SIGNING_USAGE = '1.3.6.1.5.5.7.3.3';
/** 证书剩不到这么多天就提醒：换证书要提前发一版把备用指纹换掉（docs/releasing.md 的「换钥匙」）。 */
const EXPIRY_WARNING_DAYS = 730;
const DAY_MS = 86_400_000;
const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIRECTORY_MODE = 0o700;
const JSON_INDENT = 2;

export const KEY_FILES = {
  p12: 'signing.p12',
  p12Password: 'p12-password.txt',
  indexPrivateKey: 'index-ed25519-private.pem',
} as const;
export const SIGNING_CONFIG_FILE = 'signing.json';

interface CertificateEntry {
  readonly role: KeyRole;
  readonly sha1: string;
}

interface IndexKeyEntry {
  readonly role: KeyRole;
  readonly keyId: string;
  readonly publicKey: string;
}

/** `scripts/release/signing.json` 的内容：全是公开的，进仓库。 */
export interface SigningConfig {
  readonly format: number;
  readonly certificates: readonly CertificateEntry[];
  readonly indexKeys: readonly IndexKeyEntry[];
}

export interface KeyCheck {
  readonly role: KeyRole;
  readonly item: string;
  readonly isPassed: boolean;
  readonly detail: string;
}

/** Ed25519 公钥原始 32 字节（base64）算出的钥匙编号：`ed25519:` + sha256 的前 16 位十六进制。 */
export function indexKeyIdOf(publicKeyBase64: string): string {
  const digest = createHash('sha256').update(Buffer.from(publicKeyBase64, 'base64')).digest('hex');
  return `ed25519:${digest.slice(0, KEY_ID_HEX_LENGTH)}`;
}

function rawPublicKeyBase64(privateKeyPem: string): string {
  const spki = createPublicKey(createPrivateKey(privateKeyPem)).export({
    type: 'spki',
    format: 'der',
  });
  return spki.subarray(-ED25519_RAW_KEY_BYTES).toString('base64');
}

function writePrivateFile(path: string, content: string): void {
  writeFileSync(path, content, { mode: PRIVATE_FILE_MODE });
}

function isInsideGitWorkTree(directory: string): boolean {
  try {
    execFileSync('git', ['-C', directory, 'rev-parse', '--is-inside-work-tree'], { stdio: 'pipe' });
    return true;
  } catch {
    // git 认不出这里是仓库（退出码非 0），正是我们要的
    return false;
  }
}

/**
 * 生成之前先挡掉放错地方：仓库里（这个仓库是公开的，私钥一旦提交就收不回来）、目录里已经有东西（不覆盖旧钥匙）。
 * @throws 目录不存在、在 Git 仓库里、或者不是空的
 */
function assertSafeOutputDirectory(directory: string): void {
  if (!existsSync(directory)) {
    throw new Error(`目录「${directory}」不存在：先挂上加密磁盘映像，把挂载点传进来`);
  }
  if (isInsideGitWorkTree(directory)) {
    throw new Error(
      `目录「${directory}」在 Git 仓库里：私钥不能放进任何仓库，换成加密磁盘映像的挂载点`,
    );
  }
  if (readdirSync(directory).length > 0) {
    throw new Error(`目录「${directory}」不是空的：不覆盖已有的钥匙，换一个新的空映像`);
  }
}

/** openssl 生成自签名代码签名证书用的配置：只能签代码，不能当 CA。 */
function certificateConfig(role: KeyRole): string {
  return [
    '[req]',
    'prompt = no',
    'distinguished_name = identity',
    'x509_extensions = extensions',
    '[identity]',
    `CN = ${CERTIFICATE_NAMES[role]}`,
    '[extensions]',
    'basicConstraints = critical,CA:false',
    'keyUsage = critical,digitalSignature',
    'extendedKeyUsage = critical,codeSigning',
    'subjectKeyIdentifier = hash',
    '',
  ].join('\n');
}

function createCertificate(role: KeyRole, roleDirectory: string): string {
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-keys-'));
  try {
    const configPath = join(workDirectory, 'certificate.cnf');
    const keyPath = join(workDirectory, 'key.pem');
    const certificatePath = join(workDirectory, 'cert.pem');
    writeFileSync(configPath, certificateConfig(role));
    execFileSync(
      OPENSSL,
      [
        'req',
        '-new',
        '-newkey',
        `rsa:${String(RSA_BITS)}`,
        '-nodes',
        '-x509',
        '-sha256',
        '-days',
        String(CERTIFICATE_DAYS),
        '-config',
        configPath,
        '-keyout',
        keyPath,
        '-out',
        certificatePath,
      ],
      { stdio: 'pipe' },
    );
    const passwordPath = join(roleDirectory, KEY_FILES.p12Password);
    writePrivateFile(passwordPath, randomBytes(P12_PASSWORD_BYTES).toString('hex'));
    execFileSync(
      OPENSSL,
      [
        'pkcs12',
        '-export',
        '-inkey',
        keyPath,
        '-in',
        certificatePath,
        '-name',
        CERTIFICATE_NAMES[role],
        '-passout',
        `file:${passwordPath}`,
        '-out',
        join(roleDirectory, KEY_FILES.p12),
      ],
      { stdio: 'pipe' },
    );
    chmodSync(join(roleDirectory, KEY_FILES.p12), PRIVATE_FILE_MODE);
    return sha1Of(readFileSync(certificatePath, 'utf8'));
  } finally {
    // 临时目录里有未加密的私钥，用完立刻抹掉，不进废纸篓
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

function sha1Of(certificatePem: string): string {
  return new X509Certificate(certificatePem).fingerprint.replaceAll(':', '');
}

function createIndexKey(role: KeyRole, roleDirectory: string): IndexKeyEntry {
  const { privateKey } = generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  writePrivateFile(join(roleDirectory, KEY_FILES.indexPrivateKey), privateKeyPem);
  const publicKey = rawPublicKeyBase64(privateKeyPem);
  return { role, keyId: indexKeyIdOf(publicKey), publicKey };
}

/**
 * 在加密映像的挂载点里生成现用、备用两套钥匙，返回要进仓库的公开部分（同时写一份 `signing.json` 在映像里）。
 * 目录结构：`<目录>/current/`、`<目录>/backup/` 各放 p12、p12 口令、Ed25519 私钥。
 */
export function createSigningKeys(directory: string): SigningConfig {
  assertSafeOutputDirectory(directory);
  const certificates: CertificateEntry[] = [];
  const indexKeys: IndexKeyEntry[] = [];
  for (const role of KEY_ROLES) {
    const roleDirectory = join(directory, role);
    mkdirSync(roleDirectory, { mode: PRIVATE_DIRECTORY_MODE });
    certificates.push({ role, sha1: createCertificate(role, roleDirectory) });
    indexKeys.push(createIndexKey(role, roleDirectory));
  }
  const config: SigningConfig = { format: SIGNING_CONFIG_FORMAT, certificates, indexKeys };
  writeFileSync(join(directory, SIGNING_CONFIG_FILE), formatSigningConfig(config));
  return config;
}

export function formatSigningConfig(config: SigningConfig): string {
  return `${JSON.stringify(config, null, JSON_INDENT)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isKeyRole(value: unknown): value is KeyRole {
  return KEY_ROLES.some((role) => role === value);
}

function parseCertificateEntry(value: unknown): CertificateEntry | undefined {
  if (!isRecord(value) || !isKeyRole(value.role) || typeof value.sha1 !== 'string') {
    return undefined;
  }
  return { role: value.role, sha1: value.sha1 };
}

function parseIndexKeyEntry(value: unknown): IndexKeyEntry | undefined {
  if (
    !isRecord(value) ||
    !isKeyRole(value.role) ||
    typeof value.keyId !== 'string' ||
    typeof value.publicKey !== 'string'
  ) {
    return undefined;
  }
  return { role: value.role, keyId: value.keyId, publicKey: value.publicKey };
}

/**
 * 读 `signing.json`。格式号不认识、少了哪一项都当读不了（不兼容旧格式）。
 * @throws 文件不在、不是 JSON、或者格式不对
 */
export function readSigningConfig(path: string): SigningConfig {
  if (!existsSync(path)) {
    throw new Error(`没有「${path}」：先照 docs/releasing.md 生成钥匙，把公开的那份放进来`);
  }
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !isRecord(parsed) ||
    parsed.format !== SIGNING_CONFIG_FORMAT ||
    !Array.isArray(parsed.certificates) ||
    !Array.isArray(parsed.indexKeys)
  ) {
    throw new Error(
      `「${path}」的格式不对，要 format ${String(SIGNING_CONFIG_FORMAT)}、certificates、indexKeys`,
    );
  }
  const certificates = parsed.certificates.map(parseCertificateEntry);
  const indexKeys = parsed.indexKeys.map(parseIndexKeyEntry);
  const certificateRoles = certificates.map((entry) => entry?.role);
  const indexKeyRoles = indexKeys.map((entry) => entry?.role);
  const hasEveryRole = KEY_ROLES.every(
    (role) => certificateRoles.includes(role) && indexKeyRoles.includes(role),
  );
  if (certificates.includes(undefined) || indexKeys.includes(undefined) || !hasEveryRole) {
    throw new Error(`「${path}」里现用、备用的证书指纹和 Ed25519 公钥要各一份`);
  }
  return {
    format: SIGNING_CONFIG_FORMAT,
    certificates: certificates.filter((entry) => entry !== undefined),
    indexKeys: indexKeys.filter((entry) => entry !== undefined),
  };
}

function readP12(roleDirectory: string): string {
  return execFileSync(
    OPENSSL,
    [
      'pkcs12',
      '-in',
      join(roleDirectory, KEY_FILES.p12),
      '-passin',
      `file:${join(roleDirectory, KEY_FILES.p12Password)}`,
      '-nodes',
    ],
    { stdio: 'pipe' },
  ).toString();
}

function pemBlock(pem: string, label: string): string {
  const begin = `-----BEGIN ${label}-----`;
  const end = `-----END ${label}-----`;
  const start = pem.indexOf(begin);
  const stop = pem.indexOf(end);
  if (start < 0 || stop < 0) {
    throw new Error(`p12 里没有 ${label}`);
  }
  return pem.slice(start, stop + end.length);
}

function checkCertificate(
  roleDirectory: string,
  expected: CertificateEntry,
  now: Date,
): KeyCheck[] {
  const { role } = expected;
  let pem: string;
  try {
    pem = readP12(roleDirectory);
  } catch (error) {
    return [{ role, item: 'p12 能用口令打开', isPassed: false, detail: String(error) }];
  }
  const certificate = new X509Certificate(pemBlock(pem, 'CERTIFICATE'));
  const certificatePublicKey = certificate.publicKey.export({ type: 'spki', format: 'der' });
  const privateKeyPublicKey = createPublicKey(
    createPrivateKey(pemBlock(pem, 'PRIVATE KEY')),
  ).export({ type: 'spki', format: 'der' });
  const sha1 = sha1Of(certificate.toString());
  const daysLeft = Math.floor((new Date(certificate.validTo).getTime() - now.getTime()) / DAY_MS);
  return [
    { role, item: 'p12 能用口令打开', isPassed: true, detail: '' },
    {
      role,
      item: '证书指纹跟 signing.json 一样',
      isPassed: sha1 === expected.sha1,
      detail: `映像里 ${sha1}，signing.json 里 ${expected.sha1}`,
    },
    {
      role,
      item: '私钥跟证书配对',
      isPassed: certificatePublicKey.equals(privateKeyPublicKey),
      detail: '',
    },
    {
      role,
      item: '证书用途是代码签名',
      isPassed: (certificate.keyUsage ?? []).includes(CODE_SIGNING_USAGE),
      detail: '',
    },
    {
      role,
      item: `证书还有 ${String(EXPIRY_WARNING_DAYS)} 天以上才过期`,
      isPassed: daysLeft >= EXPIRY_WARNING_DAYS,
      detail: `还剩 ${String(daysLeft)} 天`,
    },
  ];
}

function checkIndexKey(roleDirectory: string, expected: IndexKeyEntry): KeyCheck[] {
  const { role } = expected;
  const privateKeyPem = readFileSync(join(roleDirectory, KEY_FILES.indexPrivateKey), 'utf8');
  const publicKey = rawPublicKeyBase64(privateKeyPem);
  const sample = randomBytes(SIGNATURE_SAMPLE_BYTES);
  const signature = sign(null, sample, createPrivateKey(privateKeyPem));
  const expectedPublicKey = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(expected.publicKey, 'base64')]),
    format: 'der',
    type: 'spki',
  });
  return [
    {
      role,
      item: 'Ed25519 公钥跟 signing.json 一样',
      isPassed: publicKey === expected.publicKey,
      detail: '',
    },
    {
      role,
      item: 'Ed25519 钥匙编号对得上',
      isPassed: indexKeyIdOf(expected.publicKey) === expected.keyId,
      detail: `算出来 ${indexKeyIdOf(expected.publicKey)}，signing.json 里 ${expected.keyId}`,
    },
    {
      role,
      item: '用私钥签、用 signing.json 的公钥核得过',
      isPassed: verify(null, sample, expectedPublicKey, signature),
      detail: '',
    },
  ];
}

/** 核一份备份：每把私钥都能用、跟仓库里的公开部分对得上。不改任何文件。 */
export function checkSigningKeys(directory: string, config: SigningConfig, now: Date): KeyCheck[] {
  const checks: KeyCheck[] = [];
  for (const role of KEY_ROLES) {
    const roleDirectory = join(directory, role);
    const certificate = config.certificates.find((entry) => entry.role === role);
    const indexKey = config.indexKeys.find((entry) => entry.role === role);
    if (certificate === undefined || indexKey === undefined) {
      throw new Error(`signing.json 里少了 ${role}`);
    }
    checks.push(...checkCertificate(roleDirectory, certificate, now));
    checks.push(...checkIndexKey(roleDirectory, indexKey));
  }
  return checks;
}
