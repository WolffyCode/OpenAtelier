/**
 * 在 Node 里把插件跑一遍、记下它登记的东西（需求 0241，设计第 3.3 节）：生成一个入口，把插件的入口和记录器
 * （`record-runtime.ts`）一起按 Node 条件打成一个包——插件、sdk、zod 在同一个包里，记录器认得出插件的契约；页面那份
 * 共享模块的浏览器版（顶层碰 `document` 的依赖）按 Node 条件打就绕开了。在子进程里跑，超过 5 秒杀掉（第三条规矩）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import type { PluginEntries } from './plugin-directory.ts';
import type { Recording } from './record-runtime.ts';

/** 记录最多跑这么久（设计第 3.3 节第三条规矩）。 */
const RECORD_TIMEOUT_SECONDS = 5;
const MILLISECONDS_PER_SECOND = 1000;
const RECORD_TIMEOUT_MS = RECORD_TIMEOUT_SECONDS * MILLISECONDS_PER_SECOND;

const RUNTIME_FILE = fileURLToPath(new URL('record-runtime.ts', import.meta.url));
const ENTRY_FILE = 'record-entry.ts';
const BUNDLE_FILE = 'record.mjs';
const RESULT_FILE = 'recording.json';
const NODE_PREFIX = 'node:';

/**
 * 记录子进程只拿这几个环境变量：插件代码和它打进来的依赖在子进程里跑，不该看到打包进程的任何秘密（一审 M1）。
 */
const INHERITED_VARIABLES = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR'] as const;

function loaderOf(path: string | undefined): string {
  return path === undefined ? 'undefined' : `() => import(${JSON.stringify(path)})`;
}

function entrySource(pluginId: string, entries: PluginEntries): string {
  return [
    `import { recordAndWrite } from ${JSON.stringify(RUNTIME_FILE)};`,
    'await recordAndWrite({',
    `  pluginId: ${JSON.stringify(pluginId)},`,
    '  outputFile: process.argv[2],',
    `  page: ${loaderOf(entries.page)},`,
    `  host: ${loaderOf(entries.host)},`,
    `  shared: ${loaderOf(entries.shared)},`,
    '});',
    '',
  ].join('\n');
}

async function buildRecorder(
  plugin: { readonly directory: string; readonly id: string; readonly entries: PluginEntries },
  workDirectory: string,
): Promise<string> {
  const entry = join(workDirectory, ENTRY_FILE);
  writeFileSync(entry, entrySource(plugin.id, plugin.entries));
  await build({
    configFile: false,
    root: plugin.directory,
    mode: 'production',
    logLevel: 'warn',
    // 同 build-plugin.ts：不找、不执行插件目录里的 postcss 配置
    css: { postcss: {} },
    ssr: { noExternal: true, target: 'node' },
    build: {
      outDir: workDirectory,
      emptyOutDir: false,
      sourcemap: false,
      minify: false,
      ssr: entry,
      rolldownOptions: {
        external: (id) => id.startsWith(NODE_PREFIX) || builtinModules.includes(id),
        output: { entryFileNames: BUNDLE_FILE, chunkFileNames: 'record-chunks/[name]-[hash].mjs' },
      },
    },
  });
  return join(workDirectory, BUNDLE_FILE);
}

// 结果是记录器自己写的，只核外形
function isRecording(value: unknown): value is Recording {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'ok') === 'boolean'
  );
}

function recordEnvironment(): Record<string, string> {
  const entries = INHERITED_VARIABLES.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return Object.fromEntries(entries);
}

interface RecorderExit {
  readonly code: number | null;
  readonly isTimedOut: boolean;
  readonly stderr: string;
}

/** 子进程退出后最多再等 stderr 这么久：插件起的孙进程可能自成一组、占着 stderr 不关（预审 N1）。 */
const STDERR_GRACE_MS = 200;
/** 进程组已经没了：子进程正好在超时的边上自己退了。 */
const NO_SUCH_PROCESS = 'ESRCH';

function isNoSuchProcess(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === NO_SUCH_PROCESS;
}

/**
 * 跑记录子进程。它自成一个进程组，超时用 SIGKILL 杀整组：插件（或它的依赖）可能装了 SIGTERM 的监听再死循环，
 * 也可能起了孙进程（一审 M4）。孙进程自己再开一组（detached）就杀不到了，这个接受：记录子进程本身一定收得回来。
 * 结果在 'exit' 上收，不等 'close'：孙进程占着 stderr 时 'close' 永远不来（预审 N1）；stderr 收到多少算多少。
 */
function runRecorder(bundle: string, resultFile: string, cwd: string): Promise<RecorderExit> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bundle, resultFile], {
      cwd,
      env: recordEnvironment(),
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    let isTimedOut = false;
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    const timer = setTimeout(() => {
      isTimedOut = true;
      try {
        if (child.pid !== undefined) {
          process.kill(-child.pid, 'SIGKILL');
        }
      } catch (error) {
        if (!isNoSuchProcess(error)) {
          reject(error);
        }
      }
    }, RECORD_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const settle = () => {
        resolve({ code, isTimedOut, stderr });
      };
      if (child.stderr.closed) {
        settle();
        return;
      }
      const grace = setTimeout(() => {
        child.stderr.destroy();
      }, STDERR_GRACE_MS);
      child.stderr.once('close', () => {
        clearTimeout(grace);
        settle();
      });
    });
  });
}

/**
 * 记录一个插件的登记。`workDirectory` 放生成的入口、打出来的包和结果，要是空目录。
 * @throws 打记录用的包失败时（Vite 的错误原样抛出）；子进程超过 {@link RECORD_TIMEOUT_SECONDS} 秒、没交回结果时
 */
export async function recordRegistrations(
  plugin: { readonly directory: string; readonly id: string; readonly entries: PluginEntries },
  workDirectory: string,
): Promise<Recording> {
  mkdirSync(workDirectory, { recursive: true });
  const bundle = await buildRecorder(plugin, workDirectory);
  const resultFile = join(workDirectory, RESULT_FILE);
  const exit = await runRecorder(bundle, resultFile, workDirectory);
  if (exit.isTimedOut) {
    throw new Error(
      `记录登记超过 ${String(RECORD_TIMEOUT_SECONDS)} 秒：登记要在 apply 里同步做完，顶层不能等`,
    );
  }
  if (exit.code !== 0) {
    throw new Error(`记录登记的子进程出错：${exit.stderr || `退出码 ${String(exit.code)}`}`);
  }
  const result: unknown = JSON.parse(readFileSync(resultFile, 'utf8'));
  if (!isRecording(result)) {
    throw new Error('记录登记没交回结果');
  }
  return result;
}
