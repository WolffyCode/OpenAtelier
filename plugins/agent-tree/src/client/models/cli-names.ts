// 「Claude 会话 ID」「## Claude」里 CLI 的简称（需求 0161、0160）：维护者定的叫法是 Claude、Codex，不认得的写 CLI。
// 拷贝子菜单和导出的 Markdown 都按它写，所以放在模型里一处。

type CliShortNameKey = 'cliShortClaude' | 'cliCodex' | 'cliShortOther';

const CLI_SHORT_NAME_KEYS: ReadonlyMap<string, CliShortNameKey> = new Map([
  ['claude', 'cliShortClaude'],
  ['codex', 'cliCodex'],
]);

/** 这个提供方的 CLI 简称在字典里的键。 */
export function cliShortNameKeyOf(provider: string): CliShortNameKey {
  return CLI_SHORT_NAME_KEYS.get(provider) ?? 'cliShortOther';
}
