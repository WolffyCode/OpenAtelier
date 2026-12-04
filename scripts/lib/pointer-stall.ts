// WebKit 在负载尖峰时会有好几秒不把鼠标输入送进页面：这一段里发出去的指针事件页面一个都收不到，
// 测试本身没问题也会挂（docs/testing.md「测试纪律」）。只有这一种失败准重跑一次，怎么认在这里定。
// 认的是 SyncedMouse 失败时打的结构化标注，不是报错文字：文案改了判定也不会跟着变。

/** 页面一直没收到指针事件时，SyncedMouse 打在用例上的标注类型。 */
export const POINTER_STALL_ANNOTATION = 'openatelier:pointer-stall';

/** 标注里带的东西：这次等的是哪种事件，以及这个页面从打开起总共收到过几个指针事件。 */
export interface PointerStallDetail {
  readonly type: string;
  /** 页面收到过的指针事件个数。0 表示整段都没送进来，才算负载尖峰。 */
  readonly receivedCount: number;
}

/** 一条标注（跟 Playwright 的 TestResult.annotations 对得上）。 */
interface Annotation {
  readonly type: string;
  readonly description?: string | undefined;
}

function isDetail(value: unknown): value is PointerStallDetail {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'receivedCount' in value &&
    typeof value.receivedCount === 'number'
  );
}

function parsedDetail(description: string | undefined): PointerStallDetail | undefined {
  if (description === undefined) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(description);
  return isDetail(parsed) ? parsed : undefined;
}

/**
 * 这次失败是不是「页面整段没收到鼠标输入」：用例上打了指针停摆的标注，而且页面一个指针事件都没收到。
 * 同样的报错但页面收到过事件，说明是某一步没等到、位置不对这类真问题，不算。
 *
 * @param result 跑完的结果：状态和标注
 */
export function isPointerStall(result: {
  readonly status: string;
  readonly annotations: readonly Annotation[];
}): boolean {
  if (result.status === 'passed' || result.status === 'skipped') {
    return false;
  }
  return result.annotations.some((annotation) => {
    if (annotation.type !== POINTER_STALL_ANNOTATION) {
      return false;
    }
    return parsedDetail(annotation.description)?.receivedCount === 0;
  });
}

/** 记录停摆用例的报告器，写在 playwright 配置里；命令行给了 `--reporter` 会整体顶掉配置里的，所以要补回去。 */
const STALL_REPORTER = './scripts/e2e-stall-reporter.ts';
const REPORTER_FLAG = '--reporter';

/**
 * 保证这一趟 playwright 带着停摆报告器跑：命令行没给 `--reporter` 就用配置里的（已经带了），
 * 给了就把报告器接在它后面。
 */
export function withStallReporter(args: readonly string[]): string[] {
  const index = args.findIndex(
    (arg) => arg === REPORTER_FLAG || arg.startsWith(`${REPORTER_FLAG}=`),
  );
  if (index === -1) {
    return [...args];
  }
  const given = args[index];
  if (given === REPORTER_FLAG) {
    const value = args[index + 1] ?? '';
    return args.toSpliced(index + 1, 1, `${value},${STALL_REPORTER}`);
  }
  return args.toSpliced(index, 1, `${given},${STALL_REPORTER}`);
}
