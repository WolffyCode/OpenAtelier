/**
 * 引擎进程的环境变量：拿调用方给的基础环境（默认是 host 自己的），删掉所有继承来的引擎变量和我们自己的
 * 变量，只加引擎的数据目录。继承来的引擎变量（比如从用户自己那个引擎的终端里起 host 时带进来的）会盖过
 * config.json 里的监听地址和密码，还会让用户自己的 hooks 在我们的 agent 里触发。其余变量原样留着，
 * claude、codex 照常读自己的配置（决定 0003）。
 */

/** 引擎读数据目录的环境变量名。 */
export const ENGINE_HOME_VARIABLE = 'PASEO_HOME';

const INHERITED_PREFIXES: readonly string[] = ['PASEO_', 'OPENATELIER_'];

/** 从基础环境算出引擎进程的环境。 */
export function buildEngineEnvironment(
  baseEnvironment: NodeJS.ProcessEnv,
  engineHome: string,
): Record<string, string> {
  const kept = Object.entries(baseEnvironment).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && !INHERITED_PREFIXES.some((prefix) => entry[0].startsWith(prefix)),
  );
  return { ...Object.fromEntries(kept), [ENGINE_HOME_VARIABLE]: engineHome };
}
