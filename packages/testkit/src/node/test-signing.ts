// 测试用的签名钥匙，整个仓库只有这一份帮手（需求 0255、0262、0266）：现打的系统、官方插件包、假市场和总清单都用进程共用的那把签
// （端到端整次运行共用一把），
// 起 host 时经更新上下文把公钥交给它；要「别的钥匙签的」或者一把独立的，现生成一把。只在测试里，正式的 host 由主进程每次显式交
// 更新上下文，走不到这些钥匙
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';

// ed25519 公钥 DER 的最后 32 字节是原始公钥；host 认的格式是它的 base64（跟 host-core 的 rawPublicKeyOf 一样，testkit 不能
// import host-core）
const ED25519_RAW_KEY_BYTES = 32;
// SHA-1 指纹是 40 个十六进制字符
const SHA1_HEX_LENGTH = 40;
/** 不查更新时更新上下文里填的地址：没人听，alpha 通道本来也不去查。 */
const NO_UPDATES_URL = 'http://127.0.0.1:9';

/** 一把测试签名钥匙：私钥、私钥的 PEM、host 认的公钥（原始 32 字节的 base64）。 */
export interface TestSigningKey {
  readonly privateKey: KeyObject;
  readonly privateKeyPem: string;
  readonly publicKey: string;
}

function signingKeyOf(privateKey: KeyObject): TestSigningKey {
  return {
    privateKey,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: createPublicKey(privateKey)
      .export({ type: 'spki', format: 'der' })
      .subarray(-ED25519_RAW_KEY_BYTES)
      .toString('base64'),
  };
}

/** 现生成一把 ed25519 签名钥匙。 */
export function newTestSigningKey(): TestSigningKey {
  return signingKeyOf(generateKeyPairSync('ed25519').privateKey);
}

/**
 * 整次端到端运行共用一把钥匙时放私钥（PEM）的环境变量（需求 0266）：`globalSetup` 用自己那把打包、放进它，Playwright 把它带给
 * 每个 worker，worker 里起的 host 才认得那些包。单测进程没有它，各用各的。
 */
const RUN_SIGNING_KEY_VARIABLE = 'OPENATELIER_TEST_RUN_SIGNING_KEY';

function runSigningKey(): TestSigningKey | undefined {
  const pem = process.env[RUN_SIGNING_KEY_VARIABLE];
  return pem === undefined ? undefined : signingKeyOf(createPrivateKey(pem));
}

const processKey = runSigningKey() ?? newTestSigningKey();

/** 让这次运行之后起的子进程（Playwright 的 worker）都用这个进程的钥匙。只给端到端的 `globalSetup` 用。 */
export function shareSigningKeyWithWorkers(): void {
  process.env[RUN_SIGNING_KEY_VARIABLE] = processKey.privateKeyPem;
}

/** 这个测试进程共用的签名私钥（PEM）。 */
export const TEST_SIGNING_KEY_PEM = processKey.privateKeyPem;
/** 这个测试进程共用的签名公钥（host 认的格式）。 */
export const TEST_SIGNING_PUBLIC_KEY = processKey.publicKey;

/** 测 host 装、更新插件时的软件版本：beta 通道，共用检查才会拉总清单（假市场的条目按 0.0.1-beta 起发）。 */
export const TEST_MARKET_APP_VERSION = '0.1.0-beta';

// 更新上下文：认这个测试进程的签名钥匙，总清单从 baseUrl 拉
function updateContextOf(baseUrl: string): string {
  return JSON.stringify({
    indexPublicKey: TEST_SIGNING_PUBLIC_KEY,
    certificateSha1: '0'.repeat(SHA1_HEX_LENGTH),
    baseUrl,
    appBundle: '/Applications/OpenAtelier 测试.app',
    appName: 'OpenAtelier',
    bundleId: 'com.openatelier.test',
  });
}

/**
 * 起测试 host 时要加的环境变量：经更新上下文认这个测试进程的签名钥匙；给了假市场就按 beta 版本起、总清单从它那里拉，不给就
 * 不查更新。
 */
export function testTrustEnvironmentOf(market?: {
  readonly baseUrl: string;
}): Readonly<Record<string, string>> {
  if (market === undefined) {
    return { OPENATELIER_UPDATE_CONTEXT: updateContextOf(NO_UPDATES_URL) };
  }
  return {
    OPENATELIER_UPDATE_CONTEXT: updateContextOf(market.baseUrl),
    OPENATELIER_APP_VERSION: TEST_MARKET_APP_VERSION,
  };
}
