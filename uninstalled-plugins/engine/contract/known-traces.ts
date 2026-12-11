/**
 * 发给模型的内容里、引擎写死的字样。翻译层拦不住（在 CLI 那一侧），也不打补丁去掉，记为已知；契约测试逐条
 * 断言：出现了清单外的、清单里的没出现、出现在别的场景，都算失败，逼着清单和 README「已知痕迹」跟着更新。
 */

/** 契约测试跑的场景，每个场景一个新对话。 */
export type TraceScenario =
  'claude-turn' | 'codex-turn' | 'tool-call' | 'steer' | 'queue-batch' | 'provider-switch';

/** 清单里的一条痕迹。 */
export interface KnownTrace {
  readonly id: string;
  /** 只该出现在这个场景里。 */
  readonly scenario: TraceScenario;
  readonly pattern: RegExp;
  /** 上游写死它的位置（0.19.1）。 */
  readonly upstream: string;
}

/** 某个场景里发给模型的一段文字（请求体里的一个字符串）。 */
export interface ScenarioText {
  readonly scenario: string;
  readonly text: string;
}

/** 检查结果；三项都空才算过。 */
export interface TraceReport {
  /** 出现了引擎的名字、却不属于清单里任何一条。 */
  readonly unlisted: readonly string[];
  /** 清单里有、在它自己的场景里没出现的。 */
  readonly missing: readonly string[];
  /** 清单里的痕迹出现在了别的场景。 */
  readonly misplaced: readonly string[];
}

/** 模型能看到的已知痕迹。 */
export const KNOWN_MODEL_TRACES: readonly KnownTrace[] = [
  {
    id: '换提供方时的上下文开头',
    scenario: 'provider-switch',
    pattern: /Chat history from this Paseo conversation before switching from [\w-]+ to [\w-]+\./,
    upstream: 'packages/server/src/server/agent/provider-switch/handoff-context.ts:46',
  },
  {
    id: '排队合批时每条消息后面的标记',
    scenario: 'queue-batch',
    pattern: /<paseo-message kind="user-message" message-id="[^"]+" length="\d+"\/>/,
    upstream: 'packages/server/src/server/agent/agent-messages/envelope.ts:128',
  },
];

const ENGINE_NAME = /paseo/gi;
const CONTEXT_CHARACTERS = 60;

interface Span {
  readonly start: number;
  readonly end: number;
}

function excerpt(text: string, index: number): string {
  const start = Math.max(0, index - CONTEXT_CHARACTERS);
  return text.slice(start, index + CONTEXT_CHARACTERS).replaceAll('\n', ' ');
}

function matchesOf(pattern: RegExp, text: string): Span[] {
  const globalPattern = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
  return [...text.matchAll(globalPattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** 请求体里所有的字符串，按出现顺序。 */
export function stringLeaves(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return Object.values(value).flatMap(stringLeaves);
}

/** 拿每个场景发给模型的文字对照清单。 */
export function checkModelTraces(
  texts: readonly ScenarioText[],
  inventory: readonly KnownTrace[],
): TraceReport {
  const seenIn = new Map<string, Set<string>>(inventory.map((trace) => [trace.id, new Set()]));
  const unlisted: string[] = [];
  for (const { scenario, text } of texts) {
    const covered: Span[] = [];
    for (const trace of inventory) {
      const spans = matchesOf(trace.pattern, text);
      covered.push(...spans);
      if (spans.length > 0) {
        seenIn.get(trace.id)?.add(scenario);
      }
    }
    for (const occurrence of text.matchAll(ENGINE_NAME)) {
      const isListed = covered.some(
        (span) => occurrence.index >= span.start && occurrence.index < span.end,
      );
      if (!isListed) {
        unlisted.push(`${scenario}：…${excerpt(text, occurrence.index)}…`);
      }
    }
  }
  const missing = inventory
    .filter((trace) => seenIn.get(trace.id)?.has(trace.scenario) !== true)
    .map((trace) => `${trace.id}（该出现在 ${trace.scenario}）`);
  const misplaced = inventory.flatMap((trace) =>
    [...(seenIn.get(trace.id) ?? [])]
      .filter((scenario) => scenario !== trace.scenario)
      .map((scenario) => `${trace.id} 出现在了 ${scenario}`),
  );
  return { unlisted, missing, misplaced };
}
