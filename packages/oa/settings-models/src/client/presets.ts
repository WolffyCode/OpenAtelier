/**
 * Endpoints many people use, with their models: picking one leaves only the key to be filled in. What is picked becomes an
 * ordinary provider and does not follow this list. The addresses and models are those of cc-switch 2773c2f
 * (src/config/*ProviderPresets.ts), and none was tried against its endpoint.
 * @module
 */
import type { CliKind, Protocol, ProviderModel } from '../types.ts'

/** One endpoint to pick. */
export interface Preset {
  readonly id: string
  readonly name: string
  readonly address: string
  /** Only for DeepSeek's agent. */
  readonly protocol?: Protocol
  readonly models: readonly ProviderModel[]
}

const TO_HIGH = ['low', 'medium', 'high']
const TO_MAX = [...TO_HIGH, 'xhigh', 'max']
const LOW_HIGH_MAX = ['low', 'high', 'max']

function model(
  id: string, name: string, contextWindow: number | undefined, strengths: readonly string[], defaultStrength?: string,
): ProviderModel {
  return {
    id, name, strengths, ...contextWindow === undefined ? {} : { contextWindow },
    ...defaultStrength === undefined ? {} : { defaultStrength },
  }
}

const glm = (window: number): ProviderModel[] => [
  model('glm-5.4', 'GLM 5.4', window, LOW_HIGH_MAX, 'max'), model('glm-5.3', 'GLM 5.3', window, LOW_HIGH_MAX, 'max'),
  model('glm-5.3-flash', 'GLM 5.3 Flash', window, LOW_HIGH_MAX, 'max'),
]
const deepseek = [model('deepseek-flash', 'DeepSeek V4.1 Flash', 1_048_576, LOW_HIGH_MAX)]
const kimi = [model('kimi-k3.1-pro', 'Kimi K3.1 Pro', 1_048_576, LOW_HIGH_MAX), model('kimi-k3', 'Kimi K3', 1_048_576, LOW_HIGH_MAX)]
const minimax = [model('MiniMax-M4', 'MiniMax M4', 1_000_000, TO_MAX, 'max')]
const qwen = [model('qwen3.8-max', 'Qwen3.8 Max', 983_616, ['low', 'medium', 'xhigh'], 'xhigh')]
const ark = [model('ark-code-latest', 'Ark Code Latest', 256_000, TO_HIGH)]
const ollama = [model('gpt-oss:20b', 'gpt-oss:20b', undefined, TO_HIGH)]
const mimo = (strengths: readonly string[]): ProviderModel[] => [model('mimo-v2.6-pro', 'MiMo V2.6 Pro', 1_048_576, strengths, 'low')]
const gpt = [
  model('gpt-6-astra', 'GPT-6-Astra', 272_000, [...TO_MAX, 'ultra'], 'low'), model('gpt-6.1-sol', 'GPT-6.1-Sol', 272_000, [...TO_MAX, 'ultra'], 'low'),
  model('gpt-6-luna', 'GPT-6-Luna', 272_000, TO_MAX, 'medium'),
]

/** The endpoints by what the CLI is: one company has another address for each. */
export const PRESETS: Readonly<Record<CliKind, readonly Preset[]>> = {
  claude: [
    { id: 'glm', name: 'GLM', address: 'https://open.bigmodel.cn/api/anthropic', models: glm(1_000_000) },
    { id: 'zai', name: 'GLM (Z.ai)', address: 'https://api.z.ai/api/anthropic', models: glm(1_000_000) },
    { id: 'deepseek', name: 'DeepSeek', address: 'https://api.deepseek.com/anthropic', models: deepseek },
    { id: 'kimi', name: 'Kimi', address: 'https://api.moonshot.cn/anthropic', models: kimi },
    { id: 'minimax', name: 'MiniMax', address: 'https://api.minimax.cn/anthropic', models: minimax },
    { id: 'qwen', name: 'Qwen', address: 'https://maas.qianwenaiapi.com/apps/anthropic', models: qwen },
    { id: 'mimo', name: 'Xiaomi MiMo', address: 'https://api.xiaomimimo.com/anthropic', models: mimo(TO_HIGH) },
    { id: 'stepfun', name: 'StepFun', address: 'https://api.stepfun.com/step_plan', models: [model('step-5', 'Step 5', 1_000_000, TO_MAX, 'high')] },
    { id: 'ark', name: 'Volcengine Ark', address: 'https://ark.cn-beijing.volces.com/api/coding', models: ark },
    { id: 'openrouter', name: 'OpenRouter', address: 'https://openrouter.ai/api', models: [] },
    { id: 'ollama', name: 'Ollama', address: 'http://localhost:11434', models: ollama },
  ],
  codex: [
    { id: 'openai', name: 'OpenAI API', address: 'https://api.openai.com/v1', models: gpt },
    { id: 'glm', name: 'GLM', address: 'https://open.bigmodel.cn/api/v1', models: glm(1_048_576) },
    { id: 'zai', name: 'GLM (Z.ai)', address: 'https://api.z.ai/api/v1', models: glm(1_048_576) },
    { id: 'deepseek', name: 'DeepSeek', address: 'https://api.deepseek.com', models: deepseek },
    { id: 'kimi', name: 'Kimi', address: 'https://api.moonshot.cn/v1', models: kimi },
    { id: 'minimax', name: 'MiniMax', address: 'https://api.minimax.cn/v1', models: minimax },
    { id: 'qwen', name: 'Qwen', address: 'https://maas.qianwenaiapi.com/compatible-mode/v1', models: qwen },
    { id: 'mimo', name: 'Xiaomi MiMo', address: 'https://api.xiaomimimo.com/v1', models: mimo(['none', ...TO_HIGH]) },
    { id: 'ark', name: 'Volcengine Ark', address: 'https://ark.cn-beijing.volces.com/api/coding/v3', models: ark },
    { id: 'openrouter', name: 'OpenRouter', address: 'https://openrouter.ai/api/v1', models: [] },
    { id: 'ollama', name: 'Ollama', address: 'http://localhost:11434/v1', models: ollama },
  ],
  deepseek: [
    {
      id: 'anthropic', name: 'Anthropic', address: 'https://api.anthropic.com', protocol: 'anthropic-messages',
      models: [model('claude-opus-5-5', 'Claude Opus 5.5', 1_000_000, TO_MAX)],
    },
    {
      id: 'openai', name: 'OpenAI', address: 'https://api.openai.com/v1', protocol: 'openai-responses',
      models: [model('gpt-6-astra', 'GPT-6 Astra', 272_000, TO_MAX)],
    },
    { id: 'kimi', name: 'Kimi', address: 'https://api.moonshot.cn/v1', protocol: 'openai-completions', models: kimi },
    { id: 'glm', name: 'GLM', address: 'https://open.bigmodel.cn/api/paas/v4', protocol: 'openai-completions', models: glm(1_000_000) },
    {
      id: 'gemini', name: 'Gemini', address: 'https://generativelanguage.googleapis.com', protocol: 'google-generative-ai',
      models: [model('gemini-3.8-flash', 'Gemini 3.8 Flash', 1_048_576, TO_HIGH)],
    },
  ],
}

const LOCAL_NAMES = ['zai', 'qwen', 'mimo', 'stepfun', 'ark'] as const

/**
 * Whether an endpoint goes by another name in some languages.
 * @param id - the endpoint.
 * @returns whether its name is in the dictionaries.
 */
export function isLocalName(id: string): id is typeof LOCAL_NAMES[number] {
  return (LOCAL_NAMES as readonly string[]).includes(id)
}

/**
 * What is known of a model by its id alone.
 * @param kind - what the CLI is.
 * @param id - the model.
 * @returns it, as one of the presets has it.
 */
export function presetModel(kind: CliKind, id: string): ProviderModel | undefined {
  return PRESETS[kind].flatMap(({ models }) => models).find(known => known.id === id)
}
