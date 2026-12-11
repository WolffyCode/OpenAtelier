import type { JsonValue } from '@openatelier/sdk';

/** 提问里的一个选项。 */
interface QuestionOption {
  /** 原样：交回去的答案用它。 */
  readonly label: string;
  /** 显示的名字：去掉末尾的「(Recommended)」，另标「推荐」。 */
  readonly name: string;
  readonly isRecommended: boolean;
  readonly description: string | null;
}

/** 提问工具要问的一个问题：照两家 CLI 提问工具的参数（`questions[]`）。 */
export interface FormQuestion {
  readonly question: string;
  readonly header: string;
  readonly options: readonly QuestionOption[];
  readonly isMultiSelect: boolean;
}

/** 用户的回答：每个问题选了哪几项（下标），以及「其他，自己写」里写的字。 */
export interface QuestionAnswers {
  readonly selected: Readonly<Record<number, readonly number[]>>;
  readonly others: Readonly<Record<number, string>>;
}

// CLI 让模型把推荐的那项写成「… (Recommended)」
const RECOMMENDED_MARK = /\s*[(（](?:recommended|推荐)[)）]\s*$/iu;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseOption(raw: unknown): QuestionOption | null {
  if (!isRecord(raw) || typeof raw.label !== 'string') {
    return null;
  }
  const name = raw.label.replace(RECOMMENDED_MARK, '');
  return {
    label: raw.label,
    name,
    isRecommended: name !== raw.label,
    description: typeof raw.description === 'string' ? raw.description : null,
  };
}

function parseQuestion(raw: unknown): FormQuestion | null {
  if (!isRecord(raw) || typeof raw.question !== 'string' || !Array.isArray(raw.options)) {
    return null;
  }
  const options = raw.options.map(parseOption);
  if (options.some((option) => option === null)) {
    return null;
  }
  return {
    question: raw.question,
    header: typeof raw.header === 'string' ? raw.header : '',
    options: options.filter((option): option is QuestionOption => option !== null),
    isMultiSelect: raw.multiSelect === true,
  };
}

/**
 * 从提问请求的参数里读出问题；格式不认识时返回 `null`（界面就只给「不回答」）。照内部引擎的界面：
 * 参数里有 `questions` 数组，每个问题有问题、标题、选项、是否多选。
 */
export function parseQuestions(
  input: Readonly<Record<string, JsonValue>> | undefined,
): FormQuestion[] | null {
  const raw = input?.questions;
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const questions = raw.map(parseQuestion);
  if (questions.some((question) => question === null)) {
    return null;
  }
  return questions.filter((question): question is FormQuestion => question !== null);
}

function answerOf(question: FormQuestion, index: number, answers: QuestionAnswers): string {
  const labels = (answers.selected[index] ?? []).map(
    (option) => question.options[option]?.label ?? '',
  );
  const other = answers.others[index]?.trim() ?? '';
  return [...labels, ...(other === '' ? [] : [other])].filter((label) => label !== '').join(', ');
}

/** 先替用户选上推荐的那项：同意就直接往下，交不交还是由用户按。多选的不替。 */
export function recommendedAnswers(questions: readonly FormQuestion[]): QuestionAnswers {
  const selected = questions.flatMap((question, index) => {
    const option = question.options.findIndex((each) => each.isRecommended);
    return option < 0 || question.isMultiSelect ? [] : [[index, [option]] as const];
  });
  return { selected: Object.fromEntries(selected), others: {} };
}

/** 第几题答了没有：选了至少一项，或者自己写了字。 */
export function isQuestionAnswered(
  question: FormQuestion,
  index: number,
  answers: QuestionAnswers,
): boolean {
  return answerOf(question, index, answers) !== '';
}

/** 每个问题都答了：选了至少一项，或者自己写了字。 */
export function isAnswered(questions: readonly FormQuestion[], answers: QuestionAnswers): boolean {
  return questions.every((question, index) => isQuestionAnswered(question, index, answers));
}

/**
 * 交回去的参数：原来的参数加上 `answers`（问题 → 选的选项，多选用逗号连起来，自己写的接在后面）。
 * 照内部引擎的界面，两家 CLI 的提问工具都认这个格式。
 */
export function buildAnswerInput(
  input: Readonly<Record<string, JsonValue>> | undefined,
  questions: readonly FormQuestion[],
  answers: QuestionAnswers,
): Record<string, JsonValue> {
  const entries = questions.map((question, index) => [
    question.question,
    answerOf(question, index, answers),
  ]);
  return { ...input, answers: Object.fromEntries(entries) };
}

/** 选中或取消一项：单选时换成这一项，多选时加上或去掉。 */
export function toggleOption(
  answers: QuestionAnswers,
  question: FormQuestion,
  at: { readonly question: number; readonly option: number },
): QuestionAnswers {
  const current = answers.selected[at.question] ?? [];
  const isSelected = current.includes(at.option);
  let next: readonly number[] = [at.option];
  if (question.isMultiSelect) {
    next = isSelected ? current.filter((option) => option !== at.option) : [...current, at.option];
  }
  return { ...answers, selected: { ...answers.selected, [at.question]: next } };
}
