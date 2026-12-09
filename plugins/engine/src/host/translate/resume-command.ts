// 在终端里接着聊一个 CLI 会话的命令（需求 0161）。照 Paseo 客户端的 provider-command-templates.ts（0.19.1，
// a9a803be:packages/app/src/utils/provider-command-templates.ts）：按提供方 id 套模板，`{sessionId}` 换成 CLI 的会话编号。
// 引擎把它写在客户端里、不经协议给，所以照抄在这里；升级引擎时跟它对一遍（README「关注清单」）。

const SESSION_ID_PLACEHOLDER = '{sessionId}';

const RESUME_TEMPLATES: Readonly<Record<string, string>> = {
  codex: `codex resume ${SESSION_ID_PLACEHOLDER}`,
  claude: `claude --resume ${SESSION_ID_PLACEHOLDER}`,
  hermes: `hermes --resume ${SESSION_ID_PLACEHOLDER}`,
  pi: `pi --session ${SESSION_ID_PLACEHOLDER}`,
  omp: `omp --session ${SESSION_ID_PLACEHOLDER}`,
  opencode: `opencode --session ${SESSION_ID_PLACEHOLDER}`,
};

/** 这个提供方接着聊这段会话的命令；没有模板的提供方回 `null`。 */
export function resumeCommandOf(provider: string, sessionId: string): string | null {
  const template = RESUME_TEMPLATES[provider];
  if (template === undefined) {
    return null;
  }
  return template.replace(SESSION_ID_PLACEHOLDER, sessionId);
}
