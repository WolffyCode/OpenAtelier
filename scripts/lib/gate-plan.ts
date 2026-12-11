/**
 * 门禁每一趟跑哪几项、各带什么参数（scripts/check.ts 照这里拼命令）。按改动挑测试时（需求 0098），格式、lint、
 * 单测、端到端照挑出来的范围加参数；挑着跑的树合进 alpha 之后，合并后检查把这几项补跑全量。
 */
import type { TestSelection } from './affected.ts';
import { ENGINE_PLUGIN_DIR } from './engine-declaration.ts';
import { isPendingPath } from './pending-plugins.ts';

/** 一项检查：给人看的名字和交给 pnpm 的参数。 */
export interface Gate {
  readonly name: string;
  readonly command: readonly string[];
}

/** 这一趟是哪种门禁：只跑静态检查、快检、合并门槛、合到 beta 之前的全部；改动碰没碰到引擎那一套。 */
export interface GateMode {
  readonly kind: 'static' | 'quick' | 'merge' | 'all';
  readonly hasEngineChanges: boolean;
}

function scriptGate(name: string, script: string, args: readonly string[] = []): Gate {
  return { name, command: ['run', '--silent', script, ...args] };
}

const FORMAT = '格式';
const LINT = 'lint';
const FORMAT_GATE = scriptGate(FORMAT, 'format:check');
const LINT_GATE = scriptGate(LINT, 'lint');
// 这几项天生要看整个仓库（类型、依赖方向、没人用的代码、重复代码），或者本来就只要几秒
const WHOLE_REPOSITORY_GATES: readonly Gate[] = [
  scriptGate('类型', 'typecheck'),
  scriptGate('依赖边界', 'check:deps'),
  scriptGate('没人用的代码和依赖', 'check:unused'),
  scriptGate('重复代码', 'check:duplication'),
  scriptGate('本机路径', 'check:hygiene'),
  scriptGate('引擎名', 'check:engine-name'),
  scriptGate('写死的颜色和字号', 'check:style-tokens'),
  scriptGate('CSS 模块类名', 'check:css-modules'),
  scriptGate('shell 脚本', 'check:shell'),
  scriptGate('插件合规', 'check:plugins'),
  scriptGate('密钥', 'check:secrets'),
  scriptGate('分支约定', 'check:branch'),
];
const UNIT = '单测';
const UNIT_SCRIPT = 'test';
const UNIT_GATE = scriptGate(UNIT, UNIT_SCRIPT);
// 挑出来的包里可能一个用例都没有（比如只有类型的包），这不算挂
const NO_TESTS_IS_FINE = '--passWithNoTests';
const COVERAGE_GATE = scriptGate('单测和覆盖率', 'test:coverage');
const E2E = 'Chromium 端到端';
const E2E_SCRIPT = 'test:e2e';
const E2E_GATE = scriptGate(E2E, E2E_SCRIPT);
/** 真实引擎加真实 CLI，要一两分钟：合并门槛只在改动碰到引擎时带上，check:all 每次都跑。 */
const ENGINE_SUITE_GATE = scriptGate('引擎契约和主链路验收', 'check:engine');
// 引擎还在待改造名单里时（需求 0242）它不加载，契约测试和主链路验收都不排
const ENGINE_GATES: readonly Gate[] = isPendingPath(ENGINE_PLUGIN_DIR) ? [] : [ENGINE_SUITE_GATE];
/** Mac 客户端测试只在 macOS 上能跑，调用方据此筛掉。移出了合并门槛，合进 alpha 之后再跑：起真窗口，慢。 */
export const DESKTOP_GATE = scriptGate('Mac 客户端', 'test:desktop');
/** 门槛挑着跑时没跑全的那几项，合并后检查补上。 */
const SELECTED_IN_GATE: readonly Gate[] = [FORMAT_GATE, LINT_GATE, COVERAGE_GATE, E2E_GATE];

/** 静态检查：挑着跑时格式只查改到的文件、lint 只查挑出的目录和文件；没东西可查的那项不跑。 */
export function staticGatesFor(selection: TestSelection): Gate[] {
  if (selection.isFull) {
    return [FORMAT_GATE, LINT_GATE, ...WHOLE_REPOSITORY_GATES];
  }
  const format: Gate[] =
    selection.formatFiles.length === 0
      ? []
      : [
          {
            name: FORMAT,
            command: ['exec', 'prettier', '--check', '--ignore-unknown', ...selection.formatFiles],
          },
        ];
  const lint =
    selection.lintTargets.length === 0 ? [] : [scriptGate(LINT, 'lint', selection.lintTargets)];
  return [...format, ...lint, ...WHOLE_REPOSITORY_GATES];
}

/** 单测：全量时合并门槛带覆盖率、快检不带；挑着跑时按包的目录过滤，不带覆盖率，一个包都没挑出来就不跑。 */
function unitGatesFor(kind: GateMode['kind'], selection: TestSelection): Gate[] {
  if (selection.isFull) {
    return [kind === 'quick' ? UNIT_GATE : COVERAGE_GATE];
  }
  if (selection.unitDirs.length === 0) {
    return [];
  }
  const filters = selection.unitDirs.map((dir) => `${dir}/`);
  return [scriptGate(UNIT, UNIT_SCRIPT, [NO_TESTS_IS_FINE, ...filters])];
}

function e2eGatesFor(selection: TestSelection): Gate[] {
  if (selection.isFull || selection.e2eTargets === 'all') {
    return [E2E_GATE];
  }
  if (selection.e2eTargets.length === 0) {
    return [];
  }
  return [scriptGate(E2E, E2E_SCRIPT, selection.e2eTargets)];
}

/** 这一趟要跑哪几项测试。check:all 一直全量；只跑静态检查的没有测试。 */
export function testGatesFor(mode: GateMode, selection: TestSelection): Gate[] {
  if (mode.kind === 'all') {
    return [COVERAGE_GATE, E2E_GATE, ...ENGINE_GATES, DESKTOP_GATE];
  }
  if (mode.kind === 'quick') {
    return unitGatesFor(mode.kind, selection);
  }
  if (mode.kind === 'static') {
    return [];
  }
  const engine = mode.hasEngineChanges ? ENGINE_GATES : [];
  return [...unitGatesFor(mode.kind, selection), ...e2eGatesFor(selection), ...engine];
}

/** 合并后检查：门槛是全量跑的，只跑移出门槛的 Mac 客户端；挑着跑的（或者找不到凭据），把没跑全的补跑全量。 */
export function afterMergeGatesFor(gate: { readonly isGateFull: boolean }): Gate[] {
  return gate.isGateFull ? [DESKTOP_GATE] : [DESKTOP_GATE, ...SELECTED_IN_GATE];
}
