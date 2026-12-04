// WebKit 在负载尖峰时会有好几秒不把鼠标输入送进页面：这一段里发出去的指针事件页面一个都收不到，
// 测试本身没问题也会挂（docs/testing.md「测试纪律」）。只有这一种失败准重跑一次，怎么认在这里定。
// 认的是 SyncedMouse 失败时打的结构化标注，不是报错文字：文案改了判定也不会跟着变。
// 看的是「这次发出之后有没有进来过」，不是「这个页面一共收到过几个」：停摆常常发生在一次拖动的中途，
// 前半段的事件都在记录里，后半段整段进不来（实测 2026-12-04，alpha d7a8ddd 的合并后检查）。

/** 页面一直没收到指针事件时，SyncedMouse 打在用例上的标注类型。 */
export const POINTER_STALL_ANNOTATION = 'openatelier:pointer-stall';

/** 标注里带的东西：这次等的是哪种事件，以及等待期间、从打开起各收到过几个指针事件。 */
export interface PointerStallDetail {
  readonly type: string;
  /**
   * 这次发出之后、等待期间页面收到的指针事件个数。
   * 0 才算环境停摆：这一段里鼠标输入整个没送进页面（之前收到过多少不影响——一次拖动里前半段进得来、
   * 后半段整段进不来，实测就是这样）。大于 0 说明输入进来了，只是没对上（位置不对、被别的元素截走），那是真问题。
   */
  readonly receivedSinceSend: number;
  /** 这个页面从打开起总共收到过几个，排查时看。 */
  readonly receivedTotal: number;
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
    'receivedSinceSend' in value &&
    typeof value.receivedSinceSend === 'number' &&
    'receivedTotal' in value &&
    typeof value.receivedTotal === 'number'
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
 * 这次失败是不是「这一段鼠标输入整个没送进页面」：用例上打了指针停摆的标注，而且这次发出之后一个指针事件都没进来。
 * 等待期间收到过事件（位置不对、被别的元素截走之类）说明输入是通的，那是真问题，不算。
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
    return parsedDetail(annotation.description)?.receivedSinceSend === 0;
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
