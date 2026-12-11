/**
 * 发插件的后半段（需求 0247，方案第 5 节第 3 处）：构建 job 交出来的结果和包，签名之前、发布之前都在这里核一遍「就是这次该发的
 * 那个包」，再建预发布 release。这里只碰包的字节、不跑插件代码，签名 job 和发布 job 都用它；构建（跑插件代码的那一半）在
 * `build-plugin-release.ts`。
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSignedBy, signatureOf } from '@openatelier/host-core/release-signing';
import { productManifestSchema, type ProductManifest } from '@openatelier/protocol';
import { z } from '@openatelier/sdk';
import { fingerprintOfManifest } from '../plugins/fingerprint.ts';
import { selfCheckPackage } from '../plugins/self-check.ts';
import type { ReleaseStore } from './github-releases.ts';
import type { PluginPlan } from './plugin-plan.ts';
import type { ReleasePlan } from './release-plan.ts';
import { pluginManifestNameOf, pluginPackageNameOf } from './release-tags.ts';
import { shortCommitOf } from './versions.ts';

/** 构建 job 写的结果文件，跟包放在同一个目录里。 */
export const PLUGIN_BUILD_RESULT_FILE = 'result.json';

/**
 * 构建 job 的结果：`package:plugin` 那一行，包只记文件名（跟结果文件在同一个目录）。指纹跟上一次发布的一样就是
 * `publish: false`（「不用发」），不出包。
 */
const pluginBuildResultSchema = z.discriminatedUnion('publish', [
  z.object({ id: z.string(), fingerprint: z.string(), publish: z.literal(false) }),
  z.object({
    id: z.string(),
    fingerprint: z.string(),
    publish: z.literal(true),
    version: z.string(),
    file: z.string(),
  }),
]);

export type PluginBuildResult = z.output<typeof pluginBuildResultSchema>;

/** 核过的、这次要发的包：在哪，包里产物清单的原始字节。 */
export interface CheckedPluginPackage {
  readonly file: string;
  readonly manifestBytes: Buffer;
}

/**
 * plan 里这个插件要构建的那一条。
 * @throws plan 里没有它、或者它这次不用构建时
 */
export function pluginToBuild(plan: ReleasePlan, id: string): PluginPlan {
  const plugin = plan.plugins[id];
  if (plugin?.decision !== 'build') {
    throw new Error(`plan 里插件 ${id} 这次不用构建`);
  }
  return plugin;
}

/**
 * 读构建 job 留下的结果。
 * @throws 结果文件没有、格式不对时
 */
function readPluginBuildResult(directory: string): PluginBuildResult {
  const file = join(directory, PLUGIN_BUILD_RESULT_FILE);
  const parsed = pluginBuildResultSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(`${file} 不是构建插件写的结果`);
  }
  return parsed.data;
}

function expectSame(what: string, actual: unknown, expected: unknown): string[] {
  return actual === expected
    ? []
    : [`${what}是 ${JSON.stringify(actual)}，应当是 ${JSON.stringify(expected)}`];
}

function manifestProblemsOf(input: {
  readonly manifest: ProductManifest;
  readonly id: string;
  readonly plugin: PluginPlan;
  readonly result: PluginBuildResult;
  readonly alphaCommit: string;
  readonly recomputedFingerprint: string;
}): string[] {
  const { manifest, plugin } = input;
  // 来源：包是在合进来的那个 alpha 提交上打的。构建产物来自跑插件代码的 job，按短提交号全等核，不用前缀（空串是谁的前缀都行）
  const isBuiltFromAlpha = manifest.build.commit === shortCommitOf(input.alphaCommit);
  return [
    ...expectSame('包里的插件 id ', manifest.id, input.id),
    ...expectSame('包里的版本号', manifest.version, plugin.version),
    ...expectSame('包里的指纹', manifest.fingerprint, input.result.fingerprint),
    ...expectSame('按清单和文件现算的指纹', input.recomputedFingerprint, manifest.fingerprint),
    ...(isBuiltFromAlpha
      ? []
      : [`打包用的提交 ${manifest.build.commit} 不是合进来的 alpha 提交 ${input.alphaCommit}`]),
  ];
}

/**
 * 构建产物目录里只能有结果文件和这个插件这一版的包，都是普通文件（需求 0247 一审）：upload-artifact 会顺着符号链接传目标
 * 文件，跑插件代码的构建步骤要是放个链接指向别处，就能把 runner 上的东西传成公开仓库的产物。
 * @throws 有别的文件、目录、符号链接时
 */
function assertOnlyBuildOutputs(directory: string, allowedNames: readonly string[]): void {
  const problems = readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (!allowedNames.includes(entry.name)) {
      return [`多出来的 ${entry.name}`];
    }
    return entry.isFile() ? [] : [`${entry.name} 不是普通文件`];
  });
  if (problems.length > 0) {
    throw new Error(
      `构建产物 ${directory} 里只能有 ${allowedNames.join('、')}：\n${problems.join('\n')}`,
    );
  }
}

/**
 * 构建结果说的那个包在哪：结果是这个插件的；「不用发」时指纹确实跟上一次的一样（回 undefined）；要发时版本号是 plan 算的、
 * 指纹跟上一次的不一样、包名对、包在。只看结果文件和文件名，包的内容由调用方再核。
 * @throws 有一样对不上时
 */
function packageFileOf(input: {
  readonly id: string;
  readonly directory: string;
  readonly plugin: PluginPlan;
  readonly result: PluginBuildResult;
}): string | undefined {
  const { plugin, result } = input;
  const resultProblems = expectSame('构建结果的插件 id ', result.id, input.id);
  if (!result.publish) {
    resultProblems.push(
      ...expectSame('「不用发」的指纹', result.fingerprint, plugin.previousFingerprint),
    );
  }
  if (resultProblems.length > 0) {
    throw new Error(`插件 ${input.id} 的构建结果对不上：\n${resultProblems.join('\n')}`);
  }
  if (!result.publish) {
    return undefined;
  }
  const expectedName = pluginPackageNameOf(input.id, plugin.version);
  const packageProblems = [
    ...expectSame('构建结果的版本号', result.version, plugin.version),
    ...expectSame('包名', result.file, expectedName),
    ...(result.fingerprint === plugin.previousFingerprint ? ['要发的包指纹跟上一次的一样'] : []),
  ];
  const file = join(input.directory, expectedName);
  if (!existsSync(file)) {
    packageProblems.push(`${expectedName} 不在构建产物里`);
  }
  if (packageProblems.length > 0) {
    throw new Error(`插件 ${input.id} 的包对不上：\n${packageProblems.join('\n')}`);
  }
  return file;
}

/**
 * 核构建 job 交出来的东西就是 plan 让这个插件发的那一个：结果是这个插件的；「不用发」时指纹确实跟上一次的一样；要发时
 * 版本号是 plan 算的、指纹跟上一次的不一样、包名对、包自己拆得开核得过（给了 `publicKey` 就连签名一起核），包里的产物清单
 * 写的 id、版本、指纹、构建提交都对得上。签名之前（`publicKey` 是 null）、发布之前（给公钥，还要确实签了名、签得对）
 * 各核一次。只碰包的字节。
 * @returns 要发的包；「不用发」时是 undefined
 * @throws 有一样对不上时
 */
export async function checkPluginBuild(input: {
  readonly plan: ReleasePlan;
  readonly id: string;
  /** 构建 job 的产物目录：结果文件和包。 */
  readonly directory: string;
  readonly publicKey: string | null;
}): Promise<CheckedPluginPackage | undefined> {
  const plugin = pluginToBuild(input.plan, input.id);
  assertOnlyBuildOutputs(input.directory, [
    PLUGIN_BUILD_RESULT_FILE,
    pluginPackageNameOf(input.id, plugin.version),
  ]);
  const result = readPluginBuildResult(input.directory);
  const file = packageFileOf({ ...input, plugin, result });
  if (file === undefined) {
    return undefined;
  }
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-check-plugin-'));
  try {
    const { manifestBytes, signatureBytes } = await selfCheckPackage(
      file,
      workDirectory,
      input.publicKey,
    );
    if (input.publicKey !== null && !isSignedWith(manifestBytes, signatureBytes, input.publicKey)) {
      throw new Error(`插件 ${input.id} 的包没有用软件认的那把钥匙签名`);
    }
    const rawManifest: unknown = JSON.parse(manifestBytes.toString('utf8'));
    const manifest = productManifestSchema.parse(rawManifest);
    const problems = manifestProblemsOf({
      id: input.id,
      manifest,
      plugin,
      result,
      alphaCommit: input.plan.alphaCommit,
      // 清单里写的指纹和构建结果说的都来自构建 job，这里按清单和文件表现算一遍，「跟上一次的不一样」才是真核出来的
      recomputedFingerprint: fingerprintOfManifest(Object(rawManifest), manifest.files),
    });
    if (problems.length > 0) {
      throw new Error(`插件 ${input.id} 的包对不上：\n${problems.join('\n')}`);
    }
    return { file, manifestBytes };
  } finally {
    // 拆包自查用的临时目录
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

/** 自查对官方 id 没签名的包也放行（它没有总清单条目），发布前要的是「确实签了、签得对」。 */
function isSignedWith(
  manifestBytes: Buffer,
  signatureBytes: Buffer | null,
  publicKey: string,
): boolean {
  const signature = signatureBytes === null ? undefined : signatureOf(signatureBytes);
  return signature !== undefined && isSignedBy(manifestBytes, signature, publicKey);
}

function releaseNotesOf(manifest: ProductManifest): string {
  const changes = manifest.changes.map((change) => `- ${change.title}（${change.commit}）`);
  return [`${manifest.id} ${manifest.version}`, '', '这一版的改动：', '', ...changes].join('\n');
}

/**
 * 把核过、签好的包发成预发布 release `plugin-<id>-v<版本>`（设计第 9.2 节）：上次做到一半留下的同名草稿先删；传包和产物清单
 * （从包里取的那份字节，跟包里的一模一样，重算总清单和下次 plan 只下它）以后才发布；不设 latest。
 * @throws 这一版已经发布过（plan 该挡住的）、GitHub 操作失败时
 */
async function publishPlugin(input: {
  readonly store: ReleaseStore;
  readonly plan: ReleasePlan;
  readonly id: string;
  readonly checked: CheckedPluginPackage;
  /** 放产物清单附件的空目录。 */
  readonly workDirectory: string;
}): Promise<void> {
  const { store, id } = input;
  const plugin = pluginToBuild(input.plan, id);
  const existing = (await store.list()).find((release) => release.tag === plugin.tag);
  if (existing !== undefined && !existing.isDraft) {
    throw new Error(`${plugin.tag} 已经发布过，不覆盖`);
  }
  if (existing !== undefined) {
    console.log(`删掉上次留下的草稿 ${plugin.tag}`);
    await store.removeDraft(plugin.tag);
  }
  const manifest = productManifestSchema.parse(
    JSON.parse(input.checked.manifestBytes.toString('utf8')),
  );
  const manifestFile = join(input.workDirectory, pluginManifestNameOf(id, plugin.version));
  writeFileSync(manifestFile, input.checked.manifestBytes);
  await store.createDraft({
    tag: plugin.tag,
    targetCommit: input.plan.alphaCommit,
    title: `${id} ${plugin.version}`,
    notes: releaseNotesOf(manifest),
    isPrerelease: true,
  });
  await store.uploadAsset(plugin.tag, input.checked.file);
  await store.uploadAsset(plugin.tag, manifestFile);
  await store.publish(plugin.tag, { isLatest: false });
}

/** 签名 job 交给发布 job 的产物叫什么（工作流里 `upload-artifact` 的 name，publish-beta.test.ts 钉着）。 */
export function pluginArtifactNameOf(id: string): string {
  return `signed-plugin-${id}`;
}

/** plan 里这次要构建的一个插件，核过、要发的包。 */
export interface PlannedPluginPackage {
  readonly id: string;
  readonly checked: CheckedPluginPackage;
}

/**
 * 把 plan 里这次要构建的每个插件的签名 job 交出来的东西都用软件认的公钥核一遍；「不用发」的跳过。发布和 dry-run 重算总清单
 * 都用它，两边看到的「这次要发哪些」是同一份。
 * @throws 有一个核不过时
 */
export async function checkPlannedPlugins(input: {
  readonly plan: ReleasePlan;
  /** 这个插件的签名 job 的产物目录。 */
  readonly directoryOf: (id: string) => string;
  readonly publicKey: string;
}): Promise<PlannedPluginPackage[]> {
  const ids = Object.entries(input.plan.plugins)
    .filter(([, plugin]) => plugin.decision === 'build')
    .map(([id]) => id);
  const checked: PlannedPluginPackage[] = [];
  for (const id of ids) {
    const signed = await checkPluginBuild({
      plan: input.plan,
      id,
      directory: input.directoryOf(id),
      publicKey: input.publicKey,
    });
    if (signed === undefined) {
      console.log(`${id}：指纹跟上一次的一样，不用发`);
    } else {
      checked.push({ id, checked: signed });
    }
  }
  return checked;
}

/**
 * 发 plan 里这次要构建的每个插件：先全部核完（{@link checkPlannedPlugins}），全过了才开始发，不会核到一半发出去几个。
 * @returns 发了的 release 的 tag
 * @throws 有一个核不过、GitHub 操作失败时
 */
export async function publishPlannedPlugins(input: {
  readonly store: ReleaseStore;
  readonly plan: ReleasePlan;
  /** 这个插件的签名 job 的产物目录。 */
  readonly directoryOf: (id: string) => string;
  readonly publicKey: string;
  readonly workDirectory: string;
}): Promise<string[]> {
  const checked = await checkPlannedPlugins(input);
  for (const item of checked) {
    await publishPlugin({ ...input, ...item });
  }
  return checked.map((item) => pluginToBuild(input.plan, item.id).tag);
}
