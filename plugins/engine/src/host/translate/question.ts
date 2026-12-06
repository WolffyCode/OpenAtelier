/**
 * 提问工具的调用 → `tool.question` 的细节。引擎没有提问这一类工具细节，问题和答案各家放在不同的地方：
 * - claude 的 `AskUserQuestion`：细节是 `unknown`，`input` 是模型给的 `{ questions }`；答完后 `output` 里是 claude 回给
 *   模型的那段文字，答案写成 `"问题全文"="答案"`，几题之间用 `, ` 连起来。引擎不留结构化的答案，只能从这段文字里按
 *   问题全文去找（0.19.1 `providers/claude/agent.ts` 的 `normalizeClaudeAskUserQuestionUpdatedInput` 把答案按问题全文
 *   交给 claude，回复文字的格式是 claude 自己的，由契约测试「提问条目」一组守住）。
 * - codex 的 `request_user_input`：细节是排好版的 `plain_text`，结构化的问题和答案在工具调用的 `metadata.questions`、
 *   `metadata.answers` 里，答案按问题的 id、每题一个字符串数组（`providers/codex-app-server-agent.ts` 的
 *   `mapCodexQuestionRequestToToolCall`）。
 * 字段照引擎界面的提问表单（`packages/app/src/components/question-form-card-core.ts` 的 `parseQuestionFormQuestions`）：
 * 选项的说明、预览不是字符串就当没有，`multiSelect` 只认 `true`。
 */
import { questionDetailSchema, z, type QuestionDetail } from '@openatelier/sdk';
import type { EngineItem } from './engine-shapes.ts';

type ToolCall = Extract<EngineItem, { type: 'tool_call' }>;
type Answers = QuestionDetail['answers'];

const CLAUDE_QUESTION_TOOL = 'AskUserQuestion';
const CODEX_QUESTION_TOOL = 'request_user_input';
// 多选的答案照引擎界面交给提供方的写法，选项用它连起来；claude 回复文字里几题之间也用它隔开
const ANSWER_SEPARATOR = ', ';
const QUOTE = '"';

const optionalText = z.string().optional().catch(undefined);
const optionalFlag = z.boolean().optional().catch(undefined);

const engineQuestionSchema = z.object({
  question: z.string(),
  header: z.string(),
  options: z.array(
    z.object({ label: z.string(), description: optionalText, preview: optionalText }),
  ),
  multiSelect: optionalFlag,
});

type EngineQuestion = z.output<typeof engineQuestionSchema>;

const claudeDetailSchema = z.object({
  type: z.literal('unknown'),
  input: z.object({ questions: z.array(engineQuestionSchema).min(1) }),
  output: z.unknown(),
});

// claude 的工具回复引擎先试着按 JSON 解析，不是 JSON 就原样包成 `{ output: 文字 }`
const claudeOutputSchema = z.union([
  z.string(),
  z.object({ output: z.string() }).transform((output) => output.output),
]);

const codexMetadataSchema = z.object({
  questions: z.array(engineQuestionSchema.extend({ id: z.string() })).min(1),
  answers: z.record(z.string(), z.array(z.string())).optional(),
});

function toQuestion(question: EngineQuestion): QuestionDetail['questions'][number] {
  return {
    question: question.question,
    header: question.header,
    options: question.options.map((option) => ({
      label: option.label,
      ...(option.description === undefined ? {} : { description: option.description }),
      ...(option.preview === undefined ? {} : { preview: option.preview }),
    })),
    multiSelect: question.multiSelect === true,
  };
}

// 一题的答案从 `"问题全文"="` 之后开始，到下一题的开头（前面隔着 `", `）或者整段文字最后一个引号为止
function claudeAnswer(text: string, question: string, otherQuestions: readonly string[]) {
  const marker = `${QUOTE}${question}${QUOTE}=${QUOTE}`;
  const markerIndex = text.indexOf(marker);
  if (markerIndex === -1) {
    return null;
  }
  const start = markerIndex + marker.length;
  const nextStarts = otherQuestions
    .map((other) => text.indexOf(`${QUOTE}${ANSWER_SEPARATOR}${QUOTE}${other}${QUOTE}=`, start))
    .filter((index) => index !== -1);
  const end = nextStarts.length > 0 ? Math.min(...nextStarts) : text.lastIndexOf(QUOTE);
  return end > start ? text.slice(start, end) : null;
}

function claudeAnswers(
  call: ToolCall,
  questions: readonly EngineQuestion[],
  output: unknown,
): Answers {
  if (call.status !== 'completed') {
    return null;
  }
  const parsed = claudeOutputSchema.safeParse(output);
  const text = parsed.success ? parsed.data : '';
  const texts = questions.map((question) => question.question);
  return texts.map((question) =>
    claudeAnswer(
      text,
      question,
      texts.filter((other) => other !== question),
    ),
  );
}

function claudeQuestion(call: ToolCall): QuestionDetail | undefined {
  const detail = claudeDetailSchema.safeParse(call.detail);
  if (!detail.success) {
    return undefined;
  }
  const { questions } = detail.data.input;
  return {
    questions: questions.map(toQuestion),
    answers: claudeAnswers(call, questions, detail.data.output),
  };
}

function codexQuestion(call: ToolCall): QuestionDetail | undefined {
  const metadata = codexMetadataSchema.safeParse(call.metadata);
  if (!metadata.success) {
    return undefined;
  }
  const { questions, answers } = metadata.data;
  const isAnswered = call.status === 'completed';
  const joined: Answers = isAnswered
    ? questions.map((question) => answers?.[question.id]?.join(ANSWER_SEPARATOR) ?? null)
    : null;
  return { questions: questions.map(toQuestion), answers: joined };
}

const QUESTION_READERS: Readonly<Record<string, (call: ToolCall) => QuestionDetail | undefined>> = {
  [CLAUDE_QUESTION_TOOL]: claudeQuestion,
  [CODEX_QUESTION_TOOL]: codexQuestion,
};

/** 这次工具调用是不是提问工具（按工具名）。 */
export function isQuestionTool(call: ToolCall): boolean {
  return Object.hasOwn(QUESTION_READERS, call.name);
}

/**
 * 读出提问工具调用的问题和答案，按协议的 schema 校验。问题列表解析不了（引擎或 CLI 改了形状）返回 `undefined`，
 * 由调用方落回原来的条目类型、记日志。答案只在 `completed` 时有，还没答、被拒时为 `null`。
 */
export function toQuestionDetail(call: ToolCall): QuestionDetail | undefined {
  const read = QUESTION_READERS[call.name];
  const detail = read?.(call);
  if (detail === undefined) {
    return undefined;
  }
  const parsed = questionDetailSchema.safeParse(detail);
  return parsed.success ? parsed.data : undefined;
}
