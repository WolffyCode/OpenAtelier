import { readFileSync, writeFileSync } from 'node:fs';
import { comparePluginBaseline, readPluginBaseline } from './lib/plugin-baseline.ts';
import { listRepositoryFiles } from './lib/git.ts';
import { scanPlugins } from './lib/plugin-repository.ts';

const BASELINE_PATH = 'scripts/plugins-baseline.json';
const JSON_INDENT = 2;

if (import.meta.main) {
  let repositoryFiles: string[];
  try {
    repositoryFiles = listRepositoryFiles();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`无法列出仓库文件（请在可读取的 Git 仓库根目录运行）：${message}`);
    process.exit(1);
  }
  const problems = scanPlugins(process.cwd(), repositoryFiles);
  let baseline = readPluginBaseline(readFileSync(BASELINE_PATH, 'utf8'));
  if (process.argv.includes('--lower-baseline')) {
    baseline = comparePluginBaseline(problems, baseline).lowered;
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, JSON_INDENT)}\n`);
  }
  const { failures } = comparePluginBaseline(problems, baseline);
  for (const problem of problems) {
    const status =
      baseline[`${problem.rule}|${problem.path}`] === undefined ? problem.severity : '基线';
    console.log(`${status} ${problem.path}:${problem.line} [${problem.rule}] ${problem.message}`);
  }
  failures.forEach((failure) => console.error(failure));
  console.log(failures.length === 0 ? '插件合规检查通过' : '插件合规检查失败');
  process.exitCode = failures.length === 0 ? 0 : 1;
}
