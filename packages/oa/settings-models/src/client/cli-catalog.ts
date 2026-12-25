/**
 * The CLIs there are besides the ones this application runs: those of Paseo 0.22.2 (its provider manifest, bundled plugins and
 * packages/app/src/data/acp-provider-catalog.ts, Apache-2.0), without Claude and Codex. One can be added once everything it
 * does in its own terminal can be done here as well.
 * @module
 */
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'

/** A CLI that cannot be added yet. */
export interface CatalogCli {
  readonly id: string
  readonly name: string
  readonly about: LocalizedText
}

/** All of them, the best known first. */
export const CLI_CATALOG: readonly CatalogCli[] = [
  { id: 'gemini', name: 'Gemini CLI', about: { zh: 'Google 的命令行 agent', en: 'Google’s command-line agent' } },
  { id: 'kimi', name: 'Kimi Code CLI', about: { zh: '月之暗面的命令行 agent', en: 'Moonshot AI’s command-line agent' } },
  { id: 'opencode', name: 'OpenCode', about: { zh: '开源，自己就能接几十家模型', en: 'Open source, takes models from many providers' } },
  { id: 'pi', name: 'Pi', about: { zh: '极简的终端 agent', en: 'A minimal agent for the terminal' } },
  { id: 'omp', name: 'Oh My Pi', about: { zh: '自带批准和子 agent', en: 'With approvals and subagents of its own' } },
  { id: 'muse', name: 'Muse', about: { zh: '走自己接口的 agent', en: 'An agent with an interface of its own' } },
  { id: 'cursor', name: 'Cursor', about: { zh: 'Cursor 编辑器的命令行版', en: 'The command line of the Cursor editor' } },
  { id: 'copilot', name: 'GitHub Copilot', about: { zh: 'GitHub 的命令行 agent', en: 'GitHub’s command-line agent' } },
  { id: 'grok', name: 'Grok', about: { zh: 'xAI 的编程 agent', en: 'xAI’s coding agent' } },
  { id: 'qwen-code', name: 'Qwen Code', about: { zh: '千问的命令行 agent', en: 'Qwen’s command-line agent' } },
  { id: 'goose', name: 'goose', about: { zh: 'Block 开源的本地 agent', en: 'Block’s open-source local agent' } },
  { id: 'cline', name: 'Cline', about: { zh: '能改文件、跑命令、用浏览器', en: 'Edits files, runs commands, uses a browser' } },
  { id: 'antigravity', name: 'Antigravity', about: { zh: 'Google 的 agent 平台', en: 'Google’s agent platform' } },
  { id: 'kiro', name: 'Kiro CLI', about: { zh: '亚马逊的编程 agent', en: 'Amazon’s coding agent' } },
  { id: 'mistral-vibe', name: 'Mistral Vibe', about: { zh: 'Mistral 的编程 agent', en: 'Mistral’s coding agent' } },
  { id: 'codebuddy-code', name: 'Codebuddy Code', about: { zh: '腾讯云的编程工具', en: 'Tencent Cloud’s coding tool' } },
  { id: 'traecli', name: 'TRAE CLI', about: { zh: '字节的编程 agent', en: 'ByteDance’s coding agent' } },
  { id: 'qoder', name: 'Qoder CLI', about: { zh: '阿里的编程 agent', en: 'Alibaba’s coding agent' } },
  { id: 'minimax-code', name: 'MiniMax Code', about: { zh: 'MiniMax 的编程 agent', en: 'MiniMax’s coding agent' } },
  { id: 'glm-acp-agent', name: 'GLM Agent', about: { zh: '用智谱 GLM 的 agent', en: 'An agent on Zhipu’s GLM' } },
  { id: 'junie', name: 'Junie', about: { zh: 'JetBrains 的编程 agent', en: 'JetBrains’ coding agent' } },
  { id: 'amp-acp', name: 'Amp', about: { zh: 'Amp 的 ACP 外壳', en: 'An ACP front for Amp' } },
  { id: 'auggie', name: 'Auggie CLI', about: { zh: 'Augment Code 的 agent', en: 'Augment Code’s agent' } },
  { id: 'autohand', name: 'Autohand Code', about: { zh: 'Autohand 的编程 agent', en: 'Autohand’s coding agent' } },
  { id: 'codewhale', name: 'CodeWhale', about: { zh: '用 DeepSeek 和开放模型', en: 'On DeepSeek and open models' } },
  { id: 'cortex-code', name: 'Cortex Code', about: { zh: 'Snowflake 的编程 agent', en: 'Snowflake’s coding agent' } },
  { id: 'corust-agent', name: 'Corust Agent', about: { zh: '写 Rust 用的 agent', en: 'An agent for writing Rust' } },
  { id: 'crow-cli', name: 'crow-cli', about: { zh: '轻量的 ACP agent', en: 'A light ACP agent' } },
  { id: 'deepagents', name: 'DeepAgents', about: { zh: 'LangChain 的 agent', en: 'LangChain’s agent' } },
  { id: 'devin', name: 'Devin CLI', about: { zh: 'Cognition 的 agent', en: 'Cognition’s agent' } },
  { id: 'dimcode', name: 'DimCode', about: { zh: '多模型的编程 agent', en: 'A coding agent for several models' } },
  { id: 'dirac', name: 'Dirac', about: { zh: '省上下文的编程 agent', en: 'A coding agent that spares context' } },
  { id: 'factory-droid', name: 'Factory Droid', about: { zh: 'Factory 的编程 agent', en: 'Factory’s coding agent' } },
  { id: 'fast-agent', name: 'fast-agent', about: { zh: '能自己编排的 agent', en: 'An agent you can orchestrate' } },
  { id: 'fx', name: 'fx', about: { zh: 'Vercel Labs 的小型 agent', en: 'Vercel Labs’ small agent' } },
  { id: 'gjc', name: 'Gajae Code', about: { zh: '开源的编程 agent', en: 'An open-source coding agent' } },
  { id: 'hermes', name: 'Hermes', about: { zh: 'Nous Research 的 agent', en: 'Nous Research’s agent' } },
  { id: 'hoplite', name: 'Hoplite', about: { zh: '云端 agent 的本地桥', en: 'A local bridge to a cloud agent' } },
  { id: 'kilo', name: 'Kilo', about: { zh: '开源的编程 agent', en: 'An open-source coding agent' } },
  { id: 'minion-code', name: 'Minion Code', about: { zh: 'Minion 框架的 agent', en: 'An agent on the Minion framework' } },
  { id: 'nova', name: 'Nova', about: { zh: 'Compass 的编程 agent', en: 'Compass’s coding agent' } },
  { id: 'poolside', name: 'Poolside', about: { zh: 'Poolside 的编程 agent', en: 'Poolside’s coding agent' } },
  { id: 'sigit', name: 'siGit Code', about: { zh: '本地优先的编程 agent', en: 'A local-first coding agent' } },
  { id: 'stakpak', name: 'Stakpak', about: { zh: '管服务器和部署的 agent', en: 'An agent for servers and deployments' } },
  { id: 'vtcode', name: 'VT Code', about: { zh: '懂代码结构，多家模型', en: 'Knows the structure of code, several models' } },
]
