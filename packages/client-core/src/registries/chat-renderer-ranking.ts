import type { ChatRendererDefinition, ChatRenderSubject } from '@openatelier/sdk';

const WILDCARD = '*';
// 具体程度先比写了几个限定（toolName、cli），再比 kind 是不是完整的：一个限定要压过 kind 写完整
const QUALIFIER_WEIGHT = 2;

const patterns = new Map<string, RegExp>();

// `*` 匹配任意一段，别的字符照字面比
function globPattern(glob: string): RegExp {
  const cached = patterns.get(glob);
  if (cached !== undefined) {
    return cached;
  }
  const source = glob
    .split(WILDCARD)
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, String.raw`\$&`))
    .join('.*');
  const pattern = new RegExp(`^${source}$`, 'u');
  patterns.set(glob, pattern);
  return pattern;
}

function matchesOptional(glob: string | undefined, value: string | null): boolean {
  if (glob === undefined) {
    return true;
  }
  return value !== null && globPattern(glob).test(value);
}

/** 渲染器的 `match` 认不认这一条：种类、原始工具名、CLI 都对得上（数据版本另算）。 */
function matchesSubject(renderer: ChatRendererDefinition, subject: ChatRenderSubject): boolean {
  const { match } = renderer;
  const isKindMatched = globPattern(match.kind).test(subject.kind);
  return (
    isKindMatched &&
    matchesOptional(match.toolName, subject.toolName) &&
    matchesOptional(match.cli, subject.cli)
  );
}

// 写了 toolName 或 cli 的比只写 kind 的具体；同样多时，写完整 kind 的比通配的具体
function specificityOf(renderer: ChatRendererDefinition): number {
  const { match } = renderer;
  const qualifiers = [match.toolName, match.cli].filter((value) => value !== undefined).length;
  const isExactKind = !match.kind.includes(WILDCARD);
  return qualifiers * QUALIFIER_WEIGHT + (isExactKind ? 1 : 0);
}

/** 排序要的两样外部信息：主人给这一类指定了哪个渲染器、哪些渲染器是出厂插件登记的。 */
export interface RenderRanking {
  readonly preferredId: string | undefined;
  /** 是不是出厂插件登记的：看加载器挂的身份，不看 id（需求 0106）。 */
  readonly isBundled: (renderer: ChatRendererDefinition) => boolean;
}

/**
 * 把认这一条的渲染器按优先级排好（需求 0029）：主人指定的 → 更具体的 → 第三方先于出厂 →
 * `priority` 大的 → id。结果对同样的输入总是一样。只排序，不看数据版本和 `schema`。
 */
export function rankRenderers(
  renderers: Iterable<ChatRendererDefinition>,
  subject: ChatRenderSubject,
  ranking: RenderRanking,
): ChatRendererDefinition[] {
  const { preferredId, isBundled } = ranking;
  const matched = [...renderers].filter((renderer) => matchesSubject(renderer, subject));
  return matched.toSorted((first, second) => {
    const preference = Number(second.id === preferredId) - Number(first.id === preferredId);
    if (preference !== 0) {
      return preference;
    }
    const specificity = specificityOf(second) - specificityOf(first);
    if (specificity !== 0) {
      return specificity;
    }
    const origin = Number(isBundled(first)) - Number(isBundled(second));
    if (origin !== 0) {
      return origin;
    }
    const priority = second.priority - first.priority;
    return priority === 0 ? first.id.localeCompare(second.id) : priority;
  });
}
