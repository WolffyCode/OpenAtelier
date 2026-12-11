// 在终端里接着聊一个 CLI 会话的命令（需求 0161）。照 Paseo 客户端的 provider-command-templates.ts（0.19.1，
// a9a803be:packages/app/src/utils/provider-command-templates.ts）：按提供方 id 套模板，`{sessionId}` 换成 CLI 的会话编号。
// 引擎把它写在客户端里、不经协议给，所以照抄在这里；升级引擎时跟它对一遍（README「关注清单」）。

const SESSION_ID_PLACEHOLDER = '{sessionId}';
// 会话编号要原样贴进终端：只认字母、数字和 . _ : -，别的（空格、引号、$ 之类）不给命令，免得粘贴后被 shell 解释
const SAFE_SESSION_ID = /^[A-Za-z0-9._:-]+$/;

const RESUME_TEMPLATES: Readonly<Record<string, string>> = {
  codex: `codex resume ${SESSION_ID_PLACEHOLDER}`,
  claude: `claude --resume ${SESSION_ID_PLACEHOLDER}`,
  hermes: `hermes --resume ${SESSION_ID_PLACEHOLDER}`,
  pi: `pi --session ${SESSION_ID_PLACEHOLDER}`,
  omp: `omp --session ${SESSION_ID_PLACEHOLDER}`,
  opencode: `opencode --session ${SESSION_ID_PLACEHOLDER}`,
};

/** 这个提供方接着聊这段会话的命令；没有模板的提供方、会话编号里有不放心的字时回 `null`。 */
export function resumeCommandOf(provider: string, sessionId: string): string | null {
  const template = RESUME_TEMPLATES[provider];
  if (template === undefined || !SAFE_SESSION_ID.test(sessionId)) {
    return null;
  }
  // 用函数替换：字符串替换会把编号里的 $&、$' 当成特殊写法展开
  return template.replace(SESSION_ID_PLACEHOLDER, () => sessionId);
}
