/**
 * `pnpm test:update-install`、`pnpm test:bundled-seeds` 用的测试包和钥匙（需求 0226、0249、0268，方案第 6.2 节）：现生成一次性钥匙、
 * 照正式流程打测试包；缓存旧软件那几个提交打的测试包（{@link CACHED_RELEASES}），**连同各自那套钥匙**。测试包把公钥打进 `app.json`、换包时按运行中
 * 那个包的签名身份核新包，只缓存旧包的话，新包和新总清单用的是另一套钥匙，旧包核不过。钥匙都是测试用的，不进仓库、
 * 不进钥匙串、不碰 GitHub，跟正式钥匙无关。
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVersion } from '@openatelier/sdk';
import { RELEASE_IDENTITIES } from '@openatelier/web/desktop-bridge';
import { cacheDir } from '../lib/cache-dir.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from '../lib/git-environment.ts';
import {
  formatSigningConfig,
  generateSigningKeys,
  readSigningConfig,
  SIGNING_CONFIG_FILE,
  SIGNING_SECRETS,
} from './signing-keys.ts';

const P12_FILE = 'signing.p12';
const P12_PASSWORD_FILE = 'p12-password.txt';
const INDEX_KEY_FILE = 'index-key.pem';
const KEYS_DIRECTORY = 'keys';
const RESULT_FILE = 'result.json';
/** 缓存写完的标记，最后写：没有它就是上次做到一半，整个重来。 */
const COMPLETE_MARKER = 'cached.json';
const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIRECTORY_MODE = 0o700;

/** 缓存着打的一版旧软件：版本、提交，和那个检出里要构建的依赖（照那时的 `pnpm-workspace.yaml` 的 `allowBuilds`）。 */
export interface CachedRelease {
  readonly version: string;
  readonly commit: string;
  readonly builtDependencies: readonly string[];
}

/** 缓存着打的旧软件（每一版连同它那套钥匙）。 */
export const CACHED_RELEASES = {
  /** 第一次 beta 发的那一版：`app-v0.0.1-beta` 的提交（0233 的合并提交）。 */
  firstBeta: {
    version: '0.0.1-beta',
    commit: 'e86a25f491f20a1d7cbd4fce017c67105e73f987',
    builtDependencies: ['esbuild', 'node-pty'],
  },
  /** 插件机制骨架那一版：`app-v1.0.0-beta`（需求 0268 的 V36 退回到它再升上来）。 */
  pluginSkeleton: {
    version: '1.0.0-beta',
    commit: '21c94fccdca4bd0450a21174864acbaefded74e6',
    builtDependencies: ['esbuild'],
  },
} as const satisfies Readonly<Record<string, CachedRelease>>;

/** 一套测试钥匙落在目录里的样子：签名配置（公开），p12、口令、清单私钥（权限 600）。 */
export interface TestKeys {
  readonly signingConfig: string;
  readonly p12File: string;
  readonly p12PasswordFile: string;
  /** 清单私钥（PKCS#8 PEM）：签测试用的总清单。 */
  readonly indexKeyFile: string;
  readonly certificateSha1: string;
}

/** 目录里现成的一套钥匙。@throws 没有签名配置时 */
function keysIn(directory: string): TestKeys {
  const signingConfig = join(directory, SIGNING_CONFIG_FILE);
  return {
    signingConfig,
    p12File: join(directory, P12_FILE),
    p12PasswordFile: join(directory, P12_PASSWORD_FILE),
    indexKeyFile: join(directory, INDEX_KEY_FILE),
    certificateSha1: readSigningConfig(signingConfig).certificateSha1,
  };
}

/** 现生成一套钥匙，写进 `directory`（不存在就建，权限 700）。 */
export function writeTestKeys(directory: string): TestKeys {
  mkdirSync(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const keys = generateSigningKeys();
  const privateFile = { mode: PRIVATE_FILE_MODE };
  writeFileSync(join(directory, SIGNING_CONFIG_FILE), formatSigningConfig(keys.config));
  writeFileSync(
    join(directory, P12_FILE),
    Buffer.from(keys.secrets[SIGNING_SECRETS.p12], 'base64'),
    privateFile,
  );
  writeFileSync(
    join(directory, P12_PASSWORD_FILE),
    keys.secrets[SIGNING_SECRETS.p12Password],
    privateFile,
  );
  writeFileSync(
    join(directory, INDEX_KEY_FILE),
    keys.secrets[SIGNING_SECRETS.indexKey],
    privateFile,
  );
  return keysIn(directory);
}

/** 打好的测试包：应用在哪，`package:app --result` 写的打包结果在哪（zip 在它旁边）。 */
export interface TestPackage {
  readonly app: string;
  readonly result: string;
}

/** 这个版本的测试包叫什么：应用名按通道查表。 */
function testAppNameOf(version: string): string {
  return RELEASE_IDENTITIES[parseVersion(version).channel].appName;
}

/**
 * 测试包带不带插件包（需求 0268）：带就给种子目录；`without` 是空壳版；`before-seeds` 是 0268 以前的检出，它的 `package:app`
 * 还没有这个开关，什么都不传。
 */
export type TestPackageSeeds = { readonly directory: string } | 'without' | 'before-seeds';

function seedsArgumentsOf(seeds: TestPackageSeeds): string[] {
  if (seeds === 'before-seeds') {
    return [];
  }
  return seeds === 'without' ? ['--without-seeds'] : ['--seeds', seeds.directory];
}

/**
 * 在 `repository` 这个检出里照正式流程打一个测试包（`--test`），用 `keys` 签；不冒烟（这里接着就跑端到端）。
 * @throws 打包失败、打好的包不在该在的地方时
 */
export function packageTestApp(input: {
  readonly repository: string;
  readonly keys: TestKeys;
  readonly version: string;
  readonly out: string;
  readonly seeds: TestPackageSeeds;
}): TestPackage {
  const { keys } = input;
  const result = join(input.out, RESULT_FILE);
  execFileSync(
    'pnpm',
    [
      'package:app',
      '--test',
      '--version',
      input.version,
      '--signing-config',
      keys.signingConfig,
      '--p12',
      keys.p12File,
      '--p12-password-file',
      keys.p12PasswordFile,
      '--out',
      input.out,
      '--result',
      result,
      '--skip-smoke',
      ...seedsArgumentsOf(input.seeds),
    ],
    // package:app 里要调 git 读提交号：在别的检出里跑时，钩子带进来的 GIT_DIR 这几个会让它读成真实仓库的
    { cwd: input.repository, stdio: 'inherit', env: environmentWithout(GIT_LOCATION_VARIABLES) },
  );
  const app = join(
    input.out,
    'staging',
    'builder',
    'mac-arm64',
    `${testAppNameOf(input.version)}.app`,
  );
  if (!existsSync(app)) {
    throw new Error(`打好的包不在 ${app}`);
  }
  return { app, result };
}

/** 缓存着的旧版测试包：应用、打它用的那套钥匙、版本。 */
export interface CachedTestPackage {
  readonly app: string;
  readonly keys: TestKeys;
  readonly version: string;
}

function gitIn(repository: string, args: readonly string[]): void {
  execFileSync('git', ['-C', repository, ...args], {
    stdio: 'inherit',
    env: environmentWithout(GIT_LOCATION_VARIABLES),
  });
}

/**
 * 收掉临时检出：`git worktree remove`，再删整个临时目录（含那个检出的 node_modules 和打包产物，几个 G，自己建的，不进
 * 废纸篓），最后 `git worktree prune` 清掉登记。在 finally 里跑，哪一步失败都只打日志、接着往下做：不能盖掉打包时的原错误，
 * 也不能因为 remove 失败就把临时目录留下。
 */
function discardCheckout(repository: string, work: string): void {
  const steps: readonly (readonly [string, () => void])[] = [
    [
      '移除临时 worktree',
      () => gitIn(repository, ['worktree', 'remove', '--force', join(work, 'checkout')]),
    ],
    ['删临时目录', () => rmSync(work, { recursive: true, force: true })],
    ['清 worktree 登记', () => gitIn(repository, ['worktree', 'prune'])],
  ];
  for (const [what, run] of steps) {
    try {
      run();
    } catch (error) {
      // 清理失败不影响结果：原来的错误（要是有）照样抛出去，剩下的清理照样做
      console.log(`${what}没成：${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * 在 `release` 那个提交的临时 worktree 里，用一套新钥匙打它那一版的测试包，连同钥匙放进 `directory`。
 * 不跑那个检出根上的 prepare（它往共用的 `.git` 里装钩子、改配置）：照那时发布流水线的 build，只构建它放行的两个依赖、
 * vendor，再先下 Electron。
 */
function buildCachedRelease(repository: string, release: CachedRelease, directory: string): void {
  const environment = environmentWithout(GIT_LOCATION_VARIABLES);
  // 自己的缓存目录，上次做到一半留下的东西不要
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  chmodSync(directory, PRIVATE_DIRECTORY_MODE);
  const keys = writeTestKeys(join(directory, KEYS_DIRECTORY));
  const work = mkdtempSync(join(tmpdir(), 'oa-cached-beta-'));
  const checkout = join(work, 'checkout');
  try {
    gitIn(repository, ['worktree', 'add', '--detach', checkout, release.commit]);
    const inCheckout = (command: string, args: readonly string[]): void => {
      execFileSync(command, args, { cwd: checkout, stdio: 'inherit', env: environment });
    };
    inCheckout('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts']);
    inCheckout('pnpm', ['rebuild', '--recursive', ...release.builtDependencies]);
    inCheckout('pnpm', ['run', 'build:vendor']);
    inCheckout('pnpm', [
      '--filter',
      '@openatelier/desktop',
      'exec',
      'node',
      '-e',
      "require('electron')",
    ]);
    const built = packageTestApp({
      repository: checkout,
      keys,
      version: release.version,
      out: join(work, 'build'),
      seeds: 'before-seeds',
    });
    execFileSync('ditto', [built.app, join(directory, `${testAppNameOf(release.version)}.app`)]);
    writeFileSync(
      join(directory, COMPLETE_MARKER),
      `${JSON.stringify({ ...release, builtAt: new Date().toISOString() })}\n`,
    );
  } finally {
    discardCheckout(repository, work);
  }
}

/**
 * 缓存着的 `release` 那一版测试包和它那套钥匙（本机缓存目录，权限 700）；还没有就现打一个（要几分钟）。以后每次的新包、
 * 新总清单都用这套钥匙签，装着它的旧包才认。
 * @throws 打包失败时
 */
export function cachedReleasePackage(
  repository: string,
  release: CachedRelease,
): CachedTestPackage {
  const directory = cacheDir(join('test-packages', release.version));
  if (!existsSync(join(directory, COMPLETE_MARKER))) {
    console.log(`\n▶ 缓存里没有 ${release.version} 测试包，在 ${release.commit} 上现打一个`);
    buildCachedRelease(repository, release, directory);
  }
  return {
    app: join(directory, `${testAppNameOf(release.version)}.app`),
    keys: keysIn(join(directory, KEYS_DIRECTORY)),
    version: release.version,
  };
}
