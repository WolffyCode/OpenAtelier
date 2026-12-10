/**
 * 发版用的钥匙（需求 0232，维护者定：只放 GitHub，不做备份，不要备用）：一张自签名代码签名证书、一把签总清单的
 * Ed25519。生成时私钥只在内存里，经管道交给 gh 写进 GitHub `publish` 环境的机密，本机不留；公开的部分（证书指纹、
 * 清单公钥）写进仓库的 `scripts/release/signing.json`，签名脚本拼 DR、构建时抄进 app.json 都从那里读。
 * 丢了或泄露了就只能换一套新的：已装的软件认不出新版，要手动重装（docs/releasing.md）。
 *
 * 证书用系统自带的 `/usr/bin/openssl` 生成（不依赖另装的 OpenSSL），私钥经标准输入给它、口令经环境变量给它，
 * 不写文件；它导出的 p12 签名工具 rcodesign 直接认。钥匙不进任何钥匙串、不加信任。
 */
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rawPublicKeyOf } from '@openatelier/host-core/release-signing';
import { RELEASE_REPOSITORY } from '@openatelier/protocol';

const OPENSSL = '/usr/bin/openssl';
const SIGNING_CONFIG_FORMAT = 1;
const CERTIFICATE_NAME = 'OpenAtelier Signing';
/** 20 年：证书过期就等于换了身份，用户要重新授权、手动重装，所以一次给足。 */
const CERTIFICATE_DAYS = 7300;
const RSA_BITS = 3072;
const P12_PASSWORD_BYTES = 24;
const JSON_INDENT = 2;
/** 交给 openssl 的口令放在这个环境变量里，不上命令行（别的进程看得到命令行）。 */
const PASSWORD_VARIABLE = 'OPENATELIER_P12_PASSWORD';
/** 私钥经标准输入交给 openssl。 */
const STDIN = '/dev/stdin';

export const SIGNING_CONFIG_FILE = 'signing.json';

/** 机密放在 GitHub 的这个环境里，只许 `beta` 分支用（发布流水线的发布那一步读）。 */
export const PUBLISH_ENVIRONMENT = 'publish';

/** GitHub `publish` 环境里的三个机密（发布流水线按这几个名字读）。p12 是 base64。 */
export const SIGNING_SECRETS = {
  p12: 'OA_MAC_SIGNING_P12',
  p12Password: 'OA_MAC_SIGNING_P12_PASSWORD',
  indexKey: 'OA_INDEX_SIGNING_KEY',
} as const;

export type SigningSecretName = (typeof SIGNING_SECRETS)[keyof typeof SIGNING_SECRETS];

/** `scripts/release/signing.json` 的内容：全是公开的，进仓库。 */
export interface SigningConfig {
  readonly format: number;
  /** 证书的 SHA-1 指纹（大写十六进制）：应用认的身份是「包名 + 这张证书」。 */
  readonly certificateSha1: string;
  /** 清单公钥：Ed25519 原始 32 字节的 base64，软件只认它签的总清单。 */
  readonly indexPublicKey: string;
}

/** GitHub `publish` 环境的机密：列出已有的名字、写一个（正式由 gh 做）。GitHub 的机密只能写不能读，所以只列名字。 */
export interface PublishSecrets {
  listNames(): readonly string[];
  set(name: SigningSecretName, value: string): void;
}

/** 刚生成的一套钥匙：公开的部分，和要写进 GitHub 的三个机密（只在内存里）。 */
export interface GeneratedKeys {
  readonly config: SigningConfig;
  readonly secrets: Readonly<Record<SigningSecretName, string>>;
}

/** openssl 生成自签名代码签名证书用的配置：只能签代码，不能当 CA。全是公开的。 */
function certificateConfig(): string {
  return [
    '[req]',
    'prompt = no',
    'distinguished_name = identity',
    'x509_extensions = extensions',
    '[identity]',
    `CN = ${CERTIFICATE_NAME}`,
    '[extensions]',
    'basicConstraints = critical,CA:false',
    'keyUsage = critical,digitalSignature',
    'extendedKeyUsage = critical,codeSigning',
    'subjectKeyIdentifier = hash',
    '',
  ].join('\n');
}

function runOpenssl(args: readonly string[], input: { stdin: string; password?: string }): Buffer {
  const env =
    input.password === undefined
      ? process.env
      : { ...process.env, [PASSWORD_VARIABLE]: input.password };
  return execFileSync(OPENSSL, args, { input: input.stdin, env, stdio: ['pipe', 'pipe', 'pipe'] });
}

/** 一张证书：p12（base64）、它的口令、证书指纹。私钥只在内存和 openssl 的标准输入里。 */
function generateCertificate(): { p12Base64: string; password: string; sha1: string } {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: RSA_BITS });
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  // 只放 openssl 的配置和公开的证书，用完删掉
  const publicDirectory = mkdtempSync(join(tmpdir(), 'openatelier-certificate-'));
  try {
    const configPath = join(publicDirectory, 'certificate.cnf');
    const certificatePath = join(publicDirectory, 'certificate.pem');
    writeFileSync(configPath, certificateConfig());
    const certificatePem = runOpenssl(
      [
        'req',
        '-new',
        '-x509',
        '-sha256',
        '-days',
        String(CERTIFICATE_DAYS),
        '-key',
        STDIN,
        '-config',
        configPath,
      ],
      { stdin: keyPem },
    ).toString();
    writeFileSync(certificatePath, certificatePem);
    const password = randomBytes(P12_PASSWORD_BYTES).toString('hex');
    const p12 = runOpenssl(
      [
        'pkcs12',
        '-export',
        '-inkey',
        STDIN,
        '-in',
        certificatePath,
        '-name',
        CERTIFICATE_NAME,
        '-passout',
        `env:${PASSWORD_VARIABLE}`,
      ],
      { stdin: keyPem, password },
    );
    const sha1 = new X509Certificate(certificatePem).fingerprint.replaceAll(':', '');
    return { p12Base64: p12.toString('base64'), password, sha1 };
  } finally {
    // 里面只有配置和公开的证书，不进废纸篓
    rmSync(publicDirectory, { recursive: true, force: true });
  }
}

/** 生成一张证书和一把清单钥匙，私钥都只在返回的内存里。 */
export function generateSigningKeys(): GeneratedKeys {
  const certificate = generateCertificate();
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    config: {
      format: SIGNING_CONFIG_FORMAT,
      certificateSha1: certificate.sha1,
      indexPublicKey: rawPublicKeyOf(privateKey),
    },
    secrets: {
      [SIGNING_SECRETS.p12]: certificate.p12Base64,
      [SIGNING_SECRETS.p12Password]: certificate.password,
      [SIGNING_SECRETS.indexKey]: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    },
  };
}

export function formatSigningConfig(config: SigningConfig): string {
  return `${JSON.stringify(config, null, JSON_INDENT)}\n`;
}

/**
 * 换一套钥匙等于换了一个应用，已装的软件都认不出新版，所以本机已经有 signing.json、或者 GitHub 上已经有这几个机密，
 * 都不往下走。只看本机不够：没有 signing.json 的检出（提交还没合进 alpha、更早拉出的 worktree、另一台电脑还没 pull）
 * 里再跑一次，就会悄悄覆盖正在用的钥匙，又没有备份，跟丢了一样。
 */
function refuseIfKeysExist(configPath: string, secrets: PublishSecrets): void {
  if (existsSync(configPath)) {
    throw new Error(
      `已经有「${configPath}」：换一套钥匙等于换了一个应用，已装的软件都认不出新版。真要换，照 docs/releasing.md 先删掉它`,
    );
  }
  const ourNames: readonly string[] = Object.values(SIGNING_SECRETS);
  const existingNames = secrets.listNames().filter((name) => ourNames.includes(name));
  if (existingNames.length === 0) {
    return;
  }
  const deleteCommands = existingNames.map(
    (name) => `gh secret delete ${name} --env ${PUBLISH_ENVIRONMENT} --repo ${RELEASE_REPOSITORY}`,
  );
  throw new Error(
    [
      `GitHub 的 ${PUBLISH_ENVIRONMENT} 环境里已经有 ${existingNames.join('、')}：换一套钥匙等于换了一个应用，已装的软件都认不出新版。`,
      '真要换（或者上次写到一半），照 docs/releasing.md 先删掉再跑：',
      ...deleteCommands,
    ].join('\n'),
  );
}

/**
 * 生成一套钥匙：三个机密交给 `secrets.set`（正式是 gh 写进 publish 环境），都写进去了才把公开部分写成 `configPath`。
 * @throws 已经有 signing.json 或 GitHub 上已经有这几个机密时；openssl 或 gh 失败时（失败时什么都没写进仓库，
 * 写了一半的机密照报错里的命令删掉再跑）
 */
export function createSigningKeys(configPath: string, secrets: PublishSecrets): SigningConfig {
  refuseIfKeysExist(configPath, secrets);
  const generated = generateSigningKeys();
  for (const name of Object.values(SIGNING_SECRETS)) {
    secrets.set(name, generated.secrets[name]);
  }
  writeFileSync(configPath, formatSigningConfig(generated.config));
  return generated.config;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 读 `signing.json`。格式号不认识、少了哪一项都当读不了（不兼容旧格式）。
 * @throws 文件不在、不是 JSON、或者格式不对
 */
export function readSigningConfig(path: string): SigningConfig {
  if (!existsSync(path)) {
    throw new Error(`没有「${path}」：先照 docs/releasing.md 生成钥匙`);
  }
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !isRecord(parsed) ||
    parsed.format !== SIGNING_CONFIG_FORMAT ||
    typeof parsed.certificateSha1 !== 'string' ||
    typeof parsed.indexPublicKey !== 'string'
  ) {
    throw new Error(
      `「${path}」的格式不对，要 format ${String(SIGNING_CONFIG_FORMAT)}、certificateSha1、indexPublicKey`,
    );
  }
  return {
    format: SIGNING_CONFIG_FORMAT,
    certificateSha1: parsed.certificateSha1,
    indexPublicKey: parsed.indexPublicKey,
  };
}
