// 测试进程的签名钥匙（需求 0255，跟 0254 的插件市场测试收成这一份）：现打的系统、官方插件包、假市场的总清单都用它签，起 host
// 时经更新上下文把公钥交给它。只在测试里，正式的 host 由主进程每次显式交更新上下文，走不到这把钥匙
import { createPublicKey, generateKeyPairSync } from 'node:crypto';

// ed25519 公钥 DER 的最后 32 字节是原始公钥；host 认的格式是它的 base64（跟 host-core 的 rawPublicKeyOf 一样，testkit 不能
// import host-core）
const ED25519_RAW_KEY_BYTES = 32;
// SHA-1 指纹是 40 个十六进制字符
const SHA1_HEX_LENGTH = 40;
/** 不查更新时更新上下文里填的地址：没人听，alpha 通道本来也不去查。 */
const NO_UPDATES_URL = 'http://127.0.0.1:9';

const signingKey = generateKeyPairSync('ed25519').privateKey;

/** 这个测试进程的签名私钥（PEM）。 */
export const TEST_SIGNING_KEY_PEM = signingKey.export({ type: 'pkcs8', format: 'pem' }).toString();

/**
 * 交给测试 host 的更新上下文（环境变量 `OPENATELIER_UPDATE_CONTEXT` 的值）：认这个测试进程的签名钥匙，总清单从 `baseUrl` 拉
 * （不给就不查更新）。
 */
export function testUpdateContextOf(baseUrl: string = NO_UPDATES_URL): string {
  return JSON.stringify({
    indexPublicKey: createPublicKey(signingKey)
      .export({ type: 'spki', format: 'der' })
      .subarray(-ED25519_RAW_KEY_BYTES)
      .toString('base64'),
    certificateSha1: '0'.repeat(SHA1_HEX_LENGTH),
    baseUrl,
    appBundle: '/Applications/OpenAtelier 测试.app',
    appName: 'OpenAtelier',
    bundleId: 'com.openatelier.test',
  });
}
