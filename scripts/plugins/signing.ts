/**
 * 给一个打好的插件包签名（需求 0241，设计第 10.7 节）：发布流水线里唯一拿私钥的那一步。只碰包的字节：用 host-core 的拆包
 * 解到临时目录、读 `plugin.json` 的原始字节签名、连同 `plugin.sig` 重打成 zip，再用软件认的公钥自查。不 import 插件代码、
 * 不起 Vite、不起子进程：插件代码只在打包那一步跑，那一步拿不到私钥（两步不同进程，流水线里也是两个作业）。
 * 这里只收签名函数，私钥怎么来由命令行管。
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  MANIFEST_FILE,
  SIGNATURE_FILE,
  unpackPluginPackage,
  writeZip,
  type ZipSource,
} from '@openatelier/host-core/plugin-package';
import { productManifestSchema } from '@openatelier/protocol';
import { PackagingError, selfCheckPackage } from './self-check.ts';

/** 签名要的东西：签 `plugin.json` 原始字节的函数（回签名文件的内容），自查用的那一把公钥。 */
export interface SigningRequest {
  readonly file: string;
  readonly sign: (bytes: Buffer) => Buffer;
  readonly publicKey: string;
}

/**
 * 给包 `file` 签名，签好的包原地换掉它；同一个包签两次字节一样。签之前先自查一遍没签的包（文件表、多余文件），签完用
 * `publicKey` 再自查；任何一步没过原来的包不动。
 * @throws {@link PackagingError} 包拆不开、已经签过、自查没过时
 */
export async function signPluginPackage(request: SigningRequest): Promise<void> {
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-sign-'));
  try {
    await selfCheckPackage(request.file, workDirectory, null);
    const unpacked = await unpackPluginPackage(request.file, join(workDirectory, 'unsigned'));
    if (!unpacked.ok) {
      throw new PackagingError([`包拆不开：${JSON.stringify(unpacked.problem)}`]);
    }
    if (existsSync(join(unpacked.directory, SIGNATURE_FILE))) {
      throw new PackagingError([`包里已经有 ${SIGNATURE_FILE}，不重签`]);
    }
    const manifestBytes = readFileSync(join(unpacked.directory, MANIFEST_FILE));
    // 自查过了，文件表跟包里的文件一一对得上，照文件表读就是包里全部的文件
    const manifest = productManifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')));
    const sources: ZipSource[] = [
      ...Object.keys(manifest.files).map((path) => ({
        path,
        bytes: readFileSync(join(unpacked.directory, ...path.split('/'))),
      })),
      { path: MANIFEST_FILE, bytes: manifestBytes },
      { path: SIGNATURE_FILE, bytes: request.sign(manifestBytes) },
    ];
    const signed = join(workDirectory, 'signed.oaplugin');
    await writeZip(signed, sources);
    await selfCheckPackage(signed, workDirectory, request.publicKey);
    // 先拷到原包旁边再 rename 过去：rename 是原子的，拷到一半中断坏的只是旁边的临时文件，原包不动
    const replacement = join(dirname(request.file), `.${basename(request.file)}.signing`);
    try {
      copyFileSync(signed, replacement);
      renameSync(replacement, request.file);
    } finally {
      rmSync(replacement, { force: true });
    }
  } finally {
    // 拆包、重打用的临时目录，不是用户的东西
    rmSync(workDirectory, { recursive: true, force: true });
  }
}
