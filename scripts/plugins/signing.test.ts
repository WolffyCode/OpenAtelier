import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  unpackPluginPackage,
  verifyPluginPackage,
  writeZip,
} from '@openatelier/host-core/plugin-package';
import { rawPublicKeyOf, signIndex } from '@openatelier/host-core/release-signing';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { packagePlugin } from './packaging.ts';
import { PackagingError } from './self-check.ts';
import { signPluginPackage } from './signing.ts';
import { readPackageFiles } from './testing/read-package.ts';
import { fixtureRoot, removeFixtureRoot, writeFixturePlugin } from './testing/fixture-plugin.ts';

const BUILD_TEST_MS = 30_000;
const RELEASE = {
  version: '0.1.0-beta',
  build: { commit: 'abcd1234', committedAt: '2026-12-11T00:00:00+00:00' },
  changes: [],
};

let root: string;

beforeAll(() => {
  root = fixtureRoot();
});

afterAll(() => {
  removeFixtureRoot(root);
});

function keyPair(): { privateKey: KeyObject; privateKeyPem: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    privateKey,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: rawPublicKeyOf(privateKey),
  };
}

function signerOf(privateKeyPem: string): (bytes: Buffer) => Buffer {
  return (bytes) => signIndex(bytes, privateKeyPem);
}

/**
 * 手搭一个没签名的包，不经打包命令：页面部分一跑就往 `marker` 写字，看签名那一步有没有执行插件代码。
 */
async function sideEffectPackage(marker: string): Promise<string> {
  const pageCode = Buffer.from(
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\n`,
  );
  const manifest = testProductManifestOf({
    id: 'tester.side-effect',
    files: { 'page.js': createHash('sha256').update(pageCode).digest('hex') },
  });
  const file = join(mkdtempSync(join(root, '包 ')), 'tester.side-effect-0.1.0-beta.oaplugin');
  await writeZip(file, [
    { path: 'page.js', bytes: pageCode },
    { path: 'plugin.json', bytes: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
  ]);
  return file;
}

async function verifiedWith(file: string, publicKey: string) {
  const unpacked = await unpackPluginPackage(file, mkdtempSync(join(root, '核 ')));
  if (!unpacked.ok) {
    throw new Error(`拆不开：${JSON.stringify(unpacked.problem)}`);
  }
  return verifyPluginPackage(unpacked, { publicKey, pluginApi: PLUGIN_API_LEVELS });
}

async function problemsOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PackagingError) {
      return error.problems.join('\n');
    }
    throw error;
  }
  throw new Error('应该失败却成了');
}

describe('给插件包签名（需求 0241）', () => {
  test(
    '打包命令出的官方插件包：签好后带 plugin.sig，用对的公钥核得过、算官方；同一个包签两次字节一样',
    async () => {
      const keys = keyPair();
      const directory = writeFixturePlugin(root, '官方插件', { id: 'openatelier.minimal' });
      const result = await packagePlugin({
        directory,
        outDirectory: mkdtempSync(join(root, '输出 ')),
        releaseOf: () => RELEASE,
      });
      if (!result.publish) {
        throw new Error('应该出包');
      }
      expect((await readPackageFiles(result.file)).has('plugin.sig')).toBe(false);
      expect(await verifiedWith(result.file, keys.publicKey)).toMatchObject({
        ok: false,
        problem: { code: 'impostor' },
      });
      const again = join(mkdtempSync(join(root, '再签 ')), 'again.oaplugin');
      copyFileSync(result.file, again);

      await signPluginPackage({
        file: result.file,
        sign: signerOf(keys.privateKeyPem),
        publicKey: keys.publicKey,
      });
      await signPluginPackage({
        file: again,
        sign: signerOf(keys.privateKeyPem),
        publicKey: keys.publicKey,
      });

      expect((await readPackageFiles(result.file)).has('plugin.sig')).toBe(true);
      expect(await verifiedWith(result.file, keys.publicKey)).toMatchObject({
        ok: true,
        kind: 'official',
      });
      expect(readFileSync(again).equals(readFileSync(result.file))).toBe(true);
    },
    BUILD_TEST_MS,
  );

  test('只碰包的字节：包里的插件代码有副作用，签名时不执行', async () => {
    const keys = keyPair();
    const marker = join(mkdtempSync(join(root, '记号 ')), 'ran.txt');
    const file = await sideEffectPackage(marker);

    await signPluginPackage({
      file,
      sign: signerOf(keys.privateKeyPem),
      publicKey: keys.publicKey,
    });

    expect(existsSync(marker)).toBe(false);
    expect(await verifiedWith(file, keys.publicKey)).toMatchObject({ ok: true });
  });

  test('私钥跟软件认的公钥对不上：自查核不过，原来的包一个字节都不动', async () => {
    const signer = keyPair();
    const other = keyPair();
    const file = await sideEffectPackage(join(root, '不会写的记号'));
    const before = readFileSync(file);

    const message = await problemsOf(
      signPluginPackage({
        file,
        sign: signerOf(signer.privateKeyPem),
        publicKey: other.publicKey,
      }),
    );

    expect(message).toContain('bad-signature');
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  test('已经签过的包不重签', async () => {
    const keys = keyPair();
    const file = await sideEffectPackage(join(root, '不会写的记号'));
    const request = { file, sign: signerOf(keys.privateKeyPem), publicKey: keys.publicKey };
    await signPluginPackage(request);

    expect(await problemsOf(signPluginPackage(request))).toContain('已经有 plugin.sig');
  });
});
