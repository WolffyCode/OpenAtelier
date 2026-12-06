import type { ChatRendererDefinition, ChatRenderSubject } from '@openatelier/sdk';

/** 本仓库自带插件的 id 前缀：同样具体时，第三方插件的渲染器排在它们前面（需求 0029）。 */
const BUILTIN_PLUGIN_PREFIX = 'openatelier.';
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

function isBuiltin(renderer: ChatRendererDefinition): boolean {
  return renderer.id.startsWith(BUILTIN_PLUGIN_PREFIX);
}

/**
 * 把认这一条的渲染器按优先级排好（需求 0029）：主人指定的 → 更具体的 → 第三方先于自带 →
 * `priority` 大的 → id。结果对同样的输入总是一样。只排序，不看数据版本和 `schema`。
 */
export function rankRenderers(
  renderers: Iterable<ChatRendererDefinition>,
  subject: ChatRenderSubject,
  preferredId: string | undefined,
): ChatRendererDefinition[] {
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
    const origin = Number(isBuiltin(first)) - Number(isBuiltin(second));
    if (origin !== 0) {
      return origin;
    }
    const priority = second.priority - first.priority;
    return priority === 0 ? first.id.localeCompare(second.id) : priority;
  });
}
