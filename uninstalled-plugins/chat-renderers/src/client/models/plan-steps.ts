import type { PermissionRequest } from '@openatelier/sdk';

/** 计划里的一块：普通文字照 Markdown 显示，步骤能勾掉、能写意见。 */
export type PlanBlock =
  | { readonly kind: 'text'; readonly markdown: string }
  | { readonly kind: 'step'; readonly index: number; readonly markdown: string };

/** 用户对一步的处理：去掉、写了意见。 */
export interface StepReview {
  readonly isDropped: boolean;
  readonly comment: string;
}

/** 意见拼成一段话时用的句子，由界面按语言给。 */
export interface PlanFeedbackWords {
  readonly intro: string;
  readonly drop: (step: string) => string;
  readonly change: (step: string, comment: string) => string;
}

const FENCE = /^\s*(?:```|~~~)/u;
const LIST_STEP = /^\d+[.)]\s+/u;
const HEADING = /^(?<marks>#{1,6})\s/u;
const HEADING_STEP = /^#{1,6}\s+(?:步骤\s*|Step\s+)?\d+\s*[.)、:：]/iu;
const MAX_TITLE = 40;

interface Line {
  readonly text: string;
  readonly isInFence: boolean;
}

function linesOf(markdown: string): readonly Line[] {
  let isInFence = false;
  return markdown.split('\n').map((text) => {
    const isFence = FENCE.test(text);
    const line = { text, isInFence: isInFence || isFence };
    isInFence = isFence ? !isInFence : isInFence;
    return line;
  });
}

function headingLevel(line: Line): number | null {
  return line.isInFence ? null : (HEADING.exec(line.text)?.groups?.['marks']?.length ?? null);
}

// 编号标题的一步，到同级或更高一级的标题之前；编号列表的一步，到下一行顶格的文字之前
function isStepOver(line: Line, stepLevel: number | null): boolean {
  if (stepLevel !== null) {
    const level = headingLevel(line);
    return level !== null && level <= stepLevel;
  }
  return !line.isInFence && /^\S/u.test(line.text);
}

/** 请求里的计划全文：claude、codex 都放在工具参数的 `plan` 里，`detail` 是空的。 */
export function planTextOf(request: PermissionRequest): string {
  const plan = request.input?.['plan'];
  if (typeof plan === 'string') {
    return plan;
  }
  return request.detail?.type === 'plan' ? request.detail.text : (request.description ?? '');
}

/**
 * 把计划拆成普通文字和步骤。有编号标题（`### 1. …`）就一个标题一步，没有才看编号列表；两种都没有时整份是一块文字。
 */
export function planBlocksOf(markdown: string): readonly PlanBlock[] {
  const lines = linesOf(markdown);
  const hasHeadingSteps = lines.some((line) => !line.isInFence && HEADING_STEP.test(line.text));
  const stepStart = hasHeadingSteps ? HEADING_STEP : LIST_STEP;
  const blocks: { kind: PlanBlock['kind']; level: number | null; lines: string[] }[] = [];
  for (const line of lines) {
    const current = blocks.at(-1);
    if (!line.isInFence && stepStart.test(line.text)) {
      blocks.push({ kind: 'step', level: headingLevel(line), lines: [line.text] });
    } else if (
      current === undefined ||
      (current.kind === 'step' && isStepOver(line, current.level))
    ) {
      blocks.push({ kind: 'text', level: null, lines: [line.text] });
    } else {
      current.lines.push(line.text);
    }
  }
  let stepCount = 0;
  return blocks.flatMap((block): PlanBlock[] => {
    const content = block.lines.join('\n').trimEnd();
    if (block.kind === 'step') {
      stepCount += 1;
      return [{ kind: 'step', index: stepCount - 1, markdown: content }];
    }
    return content.trim() === '' ? [] : [{ kind: 'text', markdown: content }];
  });
}

// 意见里怎么指这一步：它的第一行，去掉 Markdown 的记号，太长截断
function stepTitle(markdown: string): string {
  const [first = ''] = markdown.split('\n');
  const title = first.replace(/^#{1,6}\s+/u, '').replaceAll(/[*`]/gu, '');
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE)}…` : title;
}

/** 动过的步骤整理成一段话，发回去让它自己改计划；什么都没动返回 `null`。 */
export function planFeedbackOf(
  blocks: readonly PlanBlock[],
  reviews: ReadonlyMap<number, StepReview>,
  words: PlanFeedbackWords,
): string | null {
  const notes = blocks.flatMap((block) => {
    const review = block.kind === 'step' ? reviews.get(block.index) : undefined;
    if (review?.isDropped === true) {
      return [words.drop(stepTitle(block.markdown))];
    }
    const comment = review?.comment.trim() ?? '';
    return comment === '' ? [] : [words.change(stepTitle(block.markdown), comment)];
  });
  return notes.length === 0 ? null : [words.intro, ...notes.map((note) => `- ${note}`)].join('\n');
}
