/**
 * 插件的指纹（需求 0241，设计第 8.2 节）：对两样一起算 sha256——包里每个文件的「路径 + sha256」按路径排好；产物清单去掉
 * `version`、`build`、`changes`、`files`、`fingerprint` 以后按键排好、去掉空白。同一份源码打两次一样；只改注释（构建去掉了
 * 注释）、只改测试（不进包）不变，所以流水线拿它判断「不用发」。
 */
import { createHash } from 'node:crypto';

/** 按键排好、去掉空白的 JSON：同样的内容不管键的先后，写出来都一样。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (typeof nested !== 'object' || nested === null || Array.isArray(nested)) {
      return nested;
    }
    const entries = Object.entries(nested).toSorted(([left], [right]) => (left < right ? -1 : 1));
    return Object.fromEntries(entries);
  });
}

/** 一个文件内容的 sha256（十六进制）。 */
export function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 指纹：`core` 是产物清单里不随发布变的部分，`files` 是包里除 `plugin.json`、`plugin.sig` 以外每个文件的 sha256。 */
export function fingerprintOf(core: object, files: Readonly<Record<string, string>>): string {
  const hash = createHash('sha256');
  for (const path of Object.keys(files).toSorted()) {
    hash.update(`${path}\0${files[path] ?? ''}\n`);
  }
  hash.update('\0');
  hash.update(canonicalJson(core));
  return hash.digest('hex');
}

/** 产物清单里不算进指纹的字段：随发布变的，和从文件算出来的。 */
const NOT_FINGERPRINTED = ['version', 'build', 'changes', 'files', 'fingerprint'] as const;

/**
 * 从一份完整的产物清单（`plugin.json` 原样解析出来的对象）现算指纹，跟打包时算的是同一个：拿到别人交来的包时用它核
 * 「清单里写的指纹」是真的（需求 0247）。
 */
export function fingerprintOfManifest(
  manifest: Readonly<Record<string, unknown>>,
  files: Readonly<Record<string, string>>,
): string {
  const core = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => !NOT_FINGERPRINTED.some((field) => field === key)),
  );
  return fingerprintOf(core, files);
}
