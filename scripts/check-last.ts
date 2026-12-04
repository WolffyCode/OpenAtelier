/**
 * 看最近一次「合并后检查」（WebKit 端到端、Mac 客户端）跑成什么样：哪个提交、哪一项挂了、挂的输出。
 * 结果由 `pnpm check:after-merge` 写下（scripts/lib/after-merge.ts）。挂了就以 1 退出，脚本里好判断。
 */
import { readLatestResult } from './lib/after-merge.ts';

const NOT_RUN = 2;
/** 打印时提交号取前几位。 */
const SHORT_COMMIT = 8;
const FAILED = 1;
const PASSED = 0;

const result = readLatestResult();
if (result === undefined) {
  console.log(
    '还没跑过合并后检查。合进 alpha 之后在 alpha 的 worktree 里跑 pnpm check:after-merge。',
  );
  process.exit(NOT_RUN);
}

const when = new Date(result.at).toLocaleString('zh-CN');
console.log(
  `${result.isPassed ? '通过' : '失败'}  ${when}  ${result.branch} ${result.commit.slice(0, SHORT_COMMIT)} ${result.subject}`,
);
for (const gate of result.gates) {
  console.log(`  ${gate.isPassed ? '通过' : '失败'}  ${gate.name}`);
}
if (!result.isPassed) {
  console.error(`\n${result.output}`);
}
process.exit(result.isPassed ? PASSED : FAILED);
