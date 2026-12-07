import type { Agent, Conversation, ProviderChoice, ProviderInfo } from '@openatelier/sdk';

type ProviderModel = ProviderInfo['models'][number];

const READY = 'ready';
const UNAVAILABLE = 'unavailable';
const OFFICIAL = 'official';

function newestFirst(agents: readonly Agent[]): Agent[] {
  return agents.toSorted((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

function modelOf(
  provider: ProviderInfo,
  modelId: string | null | undefined,
): ProviderModel | undefined {
  return provider.models.find((model) => model.id === modelId);
}

function defaultModelOf(provider: ProviderInfo): ProviderModel | undefined {
  return provider.models.find((model) => model.isDefault) ?? provider.models[0];
}

/** 这个模型能用的强度里有没有它；没有就用模型的默认强度。 */
function thinkingFor(
  model: ProviderModel | undefined,
  wanted: string | null | undefined,
): string | null {
  if (model === undefined) {
    return null;
  }
  const offered = model.thinkingOptions.find((option) => option.id === wanted);
  return offered?.id ?? model.defaultThinkingOptionId;
}

function modeFor(provider: ProviderInfo, wanted: string | null | undefined): string | null {
  const offered = provider.modes.find((mode) => mode.id === wanted);
  return offered?.id ?? provider.defaultModeId;
}

/**
 * 换到某个 CLI 时的选择：照内部引擎，这个 CLI 上次（这台 host 上最近建的、用它的对话）用的模型、强度、模式；
 * 没用过、或者那个值现在不能用了，就用这个 CLI 的默认模型、模型的默认强度、CLI 的默认模式。
 */
export function choiceForProvider(
  provider: ProviderInfo,
  agents: readonly Agent[],
): ProviderChoice {
  const last = newestFirst(agents).find((agent) => agent.provider === provider.id);
  const model = modelOf(provider, last?.model) ?? defaultModelOf(provider);
  return {
    provider: provider.id,
    model: model?.id ?? null,
    thinkingOptionId: thinkingFor(model, last?.thinkingOptionId),
    modeId: modeFor(provider, last?.currentModeId),
  };
}

/**
 * 换到某个 CLI 时停在哪：照内部引擎的客户端，每个 CLI 记上次用的模型提供方，这里按这台 host 上最近建的、用这个 CLI 的对话；
 * 没用过、或者那个模型提供方现在用不了，就是 CLI 官方那一项。模型、强度、模式再按那个模型提供方上次的补上。
 * 这个 CLI 不在列表里时为 `null`。
 */
export function recallCliChoice(
  cli: string,
  providers: readonly ProviderInfo[] | null,
  agents: readonly Agent[],
): ProviderChoice | null {
  const usable = (providers ?? []).filter(
    (provider) => provider.cli === cli && provider.status !== UNAVAILABLE,
  );
  const lastUsed = newestFirst(agents)
    .map((agent) => usable.find((provider) => provider.id === agent.provider))
    .find((provider) => provider !== undefined);
  const provider = lastUsed ?? usable.find((each) => each.source === OFFICIAL);
  return provider === undefined ? null : choiceForProvider(provider, agents);
}

/**
 * 新对话默认用什么：照内部引擎，上次用的 CLI（这台 host 上最近建的对话用的那个），它还能用就用它，
 * 否则第一个能用的 CLI；都不能用时为 `null`。
 */
export function defaultChoiceOf(
  providers: readonly ProviderInfo[],
  agents: readonly Agent[],
): ProviderChoice | null {
  const ready = providers.filter((provider) => provider.status === READY);
  const lastProvider = newestFirst(agents)
    .map((agent) => ready.find((provider) => provider.id === agent.provider))
    .find((provider) => provider !== undefined);
  const provider = lastProvider ?? ready[0];
  return provider === undefined ? null : choiceForProvider(provider, agents);
}

/** 改了模型以后：新模型没有原来那档强度时换成新模型的默认强度。 */
export function withModel(
  choice: ProviderChoice,
  provider: ProviderInfo,
  modelId: string,
): ProviderChoice {
  const model = modelOf(provider, modelId);
  return {
    ...choice,
    model: modelId,
    thinkingOptionId: thinkingFor(model, choice.thinkingOptionId),
  };
}

/** 对话现在的选择：草稿是草稿里的；对话里是对话的，有暂存的切换时 CLI 那几项用暂存的。 */
export function currentChoiceOf(conversation: Conversation | undefined): ProviderChoice | null {
  if (conversation === undefined) {
    return null;
  }
  const { agent, draft, stagedSwitch } = conversation;
  if (agent === null) {
    return draft.choice;
  }
  if (stagedSwitch !== null) {
    return stagedSwitch;
  }
  return {
    provider: agent.provider,
    model: agent.model,
    thinkingOptionId: agent.thinkingOptionId,
    modeId: agent.currentModeId,
  };
}

/**
 * 补全一次选择：只说了换成哪个 CLI（没给模型）时，按这个 CLI 上次用的补上模型、强度、模式；
 * 别的原样。CLI 不在列表里时也原样，交给后台按 CLI 的默认处理。
 */
export function completeChoice(
  choice: ProviderChoice,
  providers: readonly ProviderInfo[] | null,
  agents: readonly Agent[],
): ProviderChoice {
  const provider = providers?.find((each) => each.id === choice.provider);
  if (choice.model !== undefined || provider === undefined) {
    return choice;
  }
  return choiceForProvider(provider, agents);
}

/** 新对话能不能发：选好了 CLI 就能；还在加载、一个能用的都没有时不能。 */
export type CliReadiness = 'ready' | 'loading' | 'none';

/** 现在有没有能用来发的 CLI，见 {@link CliReadiness}。已有的对话总有自己的 CLI。 */
export function cliReadinessOf(
  choice: ProviderChoice | null,
  providers: readonly ProviderInfo[] | null,
): CliReadiness {
  if (choice !== null) {
    return 'ready';
  }
  const isLoading = providers === null || providers.some((each) => each.status === 'loading');
  return isLoading ? 'loading' : 'none';
}
