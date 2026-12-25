/** The settings the model adapters of DeepSeek's agent take, by which one that does nothing is told. @module */

const COMPAT = 'compat'
/** What dsh-llm-pi-ai takes of a provider and of its models (packages/llm/llm-pi-ai/src/config.ts). */
export const PROVIDER_KEYS: ReadonlySet<string> = new Set([
  'apiKeyEnv', 'displayName', 'api', 'baseURL', 'models', 'modelOverrides', COMPAT, 'defaultContextWindow', 'defaultMaxTokens', 'defaultInput',
  'headers', 'reasoning', 'thinkingBudgets', 'cacheRetention', 'transport', 'timeoutMs', 'websocketConnectTimeoutMs', 'streamIdleTimeoutMs',
  'maxRequestImageBytes', 'maxRequestImages', 'imageOffloadCountQuantum', 'requestImageBudgetCount', 'requestImagePixelBudget',
  'requestImageMaxDimension', 'requestImageMaxBytes', 'retryPolicy',
])
/** The same of a model. */
export const MODEL_KEYS: ReadonlySet<string> = new Set(['id', 'name', 'contextWindow', 'maxTokens', 'input', 'reasoningEfforts', COMPAT])
/** What dsh-llm-deepseek takes of the provider DeepSeek's agent comes with (packages/llm/llm-deepseek/src/config.ts). */
export const OWN_PROVIDER_KEYS: ReadonlySet<string> = new Set([
  'baseURL', 'thinking', 'reasoningEffort', 'maxTokens', 'defaultContextWindow', 'models', 'streamIdleTimeoutMs', 'maxRequestFilesBytes',
  'maxInlineRequestImageBytes', 'maxImagesPerRequest', 'imageOffloadByteQuantum', 'inlineImageOffloadByteQuantum', 'imageOffloadCountQuantum',
  'fileUploadConcurrency', 'fileUploadMaxRetries', 'fileUploadRetryDelayMs', 'filesApiTimeoutMs', 'fileExpiresAfterSeconds',
  'fileRefreshMarginSeconds', 'fileQuotaCleanupBatch', 'retryPolicy',
])
/** The same of a model. */
export const OWN_MODEL_KEYS: ReadonlySet<string> = new Set([
  'id', 'name', 'description', 'contextWindow', 'maxTokens', 'imagePixelBudget', 'imageTargetBytes', 'systemPromptUpdate', 'toolUpdate', 'inputModalities',
])
