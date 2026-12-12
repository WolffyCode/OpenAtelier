import { createPrivateKey, createPublicKey, type KeyObject, sign, verify } from 'node:crypto';
import {
  INDEX_SIGNATURE_FORMAT,
  indexSignatureSchema,
  type ReleaseIndex,
  releaseIndexSchema,
} from '@openatelier/protocol';
import { isFullVersion, parseVersion } from '@openatelier/sdk';

/**
 * 总清单的签名（需求 0225）：发布流水线签、host 核，两边都调这一份，格式只在这里。签的是 `index.json` 的原始字节，
 * 不签规范化的 JSON，省得两边序列化不一致。插件包的 `plugin.sig` 用同一种签名文件，签的是 `plugin.json` 的原始字节。
 * 清单钥匙只有一把（需求 0232：不做备份、不要备用），软件认的就是 signing.json 里那一把公钥，签名文件不带钥匙编号。
 */

const ED25519_RAW_KEY_BYTES = 32;

/** 核对的结果：用得了就给出清单；用不了给一句原因，`kind` 分签名不对和格式不对。 */
export type SignedIndexReading =
  | { readonly ok: true; readonly index: ReleaseIndex }
  | { readonly ok: false; readonly kind: 'signature' | 'invalid'; readonly problem: string };

/** Ed25519 私钥对应的公钥原始 32 字节的 base64（`signing.json` 和 `app.json` 里写的就是它）。 */
export function rawPublicKeyOf(privateKey: KeyObject): string {
  const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  return spki.subarray(-ED25519_RAW_KEY_BYTES).toString('base64');
}

/** 签一份文件的原始字节，给出签名文件的内容（一行 JSON 加换行）。 */
export function signIndex(indexBytes: Buffer, privateKeyPem: string): Buffer {
  const signatureFile = {
    format: INDEX_SIGNATURE_FORMAT,
    signature: sign(null, indexBytes, createPrivateKey(privateKeyPem)).toString('base64'),
  };
  return Buffer.from(`${JSON.stringify(signatureFile)}\n`);
}

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    // 不是 JSON：当格式不对，调用方的 schema 会报
    return undefined;
  }
}

/**
 * 签名文件（`index.json.sig`、插件包的 `plugin.sig`，一种格式）里的签名；文件不是这种格式时回 `undefined`。
 */
export function signatureOf(signatureFileBytes: Buffer): Buffer | undefined {
  const signature = indexSignatureSchema.safeParse(parseJson(signatureFileBytes));
  return signature.success ? Buffer.from(signature.data.signature, 'base64') : undefined;
}

/** `bytes` 是不是 `publicKey`（Ed25519 原始 32 字节的 base64）签的：总清单和插件包都用它核。 */
export function isSignedBy(bytes: Buffer, signature: Buffer, publicKey: string): boolean {
  const key = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey, 'base64').toString('base64url') },
    format: 'jwk',
  });
  return verify(null, bytes, key, signature);
}

const APP_CHANNELS = ['beta', 'release'] as const;

/**
 * 清单里哪个通道那一版的版本号不对：不是完整版本号（比如流水线写成 `0.3.1`）、或者通道跟所在的那一节对不上。
 * 版本号的写法归 sdk，protocol 在它下面引不到，所以在这里核：读的一方拿它比版本、拼路径，格式不对就会出错。
 */
function badVersionChannelOf(index: ReleaseIndex): string | undefined {
  return APP_CHANNELS.find((channel) => {
    const entry = index.app[channel];
    if (entry === null) {
      return false;
    }
    return !isFullVersion(entry.version) || parseVersion(entry.version).channel !== channel;
  });
}

/**
 * 核对一份总清单：签名文件格式对、用认的那把公钥核得过，清单格式对、各通道的版本号对、仓库是这个仓库。哪一条不对都整份不用，
 * 不悄悄丢几条。`sequence` 只增这一条要记着见过的最大值，由读的一方自己管。
 */
export function readSignedIndex(input: {
  readonly indexBytes: Buffer;
  readonly signatureBytes: Buffer;
  /** 认的清单公钥：Ed25519 原始 32 字节的 base64（signing.json 的 `indexPublicKey`）。 */
  readonly publicKey: string;
  readonly repository: string;
}): SignedIndexReading {
  const signature = signatureOf(input.signatureBytes);
  if (signature === undefined) {
    return { ok: false, kind: 'signature', problem: '清单的签名文件格式不对' };
  }
  if (!isSignedBy(input.indexBytes, signature, input.publicKey)) {
    return { ok: false, kind: 'signature', problem: '清单的签名核不过' };
  }
  const index = releaseIndexSchema.safeParse(parseJson(input.indexBytes));
  if (!index.success) {
    return { ok: false, kind: 'invalid', problem: '清单的格式不认识' };
  }
  const badChannel = badVersionChannelOf(index.data);
  if (badChannel !== undefined) {
    return { ok: false, kind: 'invalid', problem: `清单里 ${badChannel} 那一版的版本号不对` };
  }
  if (index.data.repository !== input.repository) {
    return {
      ok: false,
      kind: 'invalid',
      problem: `清单写的仓库是 ${index.data.repository}，不是 ${input.repository}`,
    };
  }
  return { ok: true, index: index.data };
}
