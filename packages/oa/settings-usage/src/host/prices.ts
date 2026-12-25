/** What a call costs by the price list of the company that made the model, in US dollars. */
import { ANT_LING_MODELS } from '@earendil-works/pi-ai/providers/ant-ling.models'
import { ANTHROPIC_MODELS } from '@earendil-works/pi-ai/providers/anthropic.models'
import { DEEPSEEK_MODELS } from '@earendil-works/pi-ai/providers/deepseek.models'
import { GOOGLE_MODELS } from '@earendil-works/pi-ai/providers/google.models'
import { MINIMAX_CN_MODELS } from '@earendil-works/pi-ai/providers/minimax-cn.models'
import { MINIMAX_MODELS } from '@earendil-works/pi-ai/providers/minimax.models'
import { MISTRAL_MODELS } from '@earendil-works/pi-ai/providers/mistral.models'
import { MOONSHOTAI_CN_MODELS } from '@earendil-works/pi-ai/providers/moonshotai-cn.models'
import { MOONSHOTAI_MODELS } from '@earendil-works/pi-ai/providers/moonshotai.models'
import { OPENAI_MODELS } from '@earendil-works/pi-ai/providers/openai.models'
import { XAI_MODELS } from '@earendil-works/pi-ai/providers/xai.models'
import { XIAOMI_MODELS } from '@earendil-works/pi-ai/providers/xiaomi.models'
import { ZAI_CODING_CN_MODELS } from '@earendil-works/pi-ai/providers/zai-coding-cn.models'
import { ZAI_MODELS } from '@earendil-works/pi-ai/providers/zai.models'
import type { CallTokens } from '@openatelier/agent-contracts/host'
import { isHoliday } from './holidays.ts'

/** US dollars for a million tokens of each kind. */
export interface Rate extends CallTokens {}

/** A listed price, with the higher ones of a large request. */
interface Listed extends Rate { readonly tiers?: readonly (Rate & { readonly inputTokensAbove: number })[] | undefined }
interface ListedModel { readonly id: string; readonly name: string; readonly baseUrl: string; readonly cost: Listed }

const catalogs = [
  ANT_LING_MODELS, ANTHROPIC_MODELS, DEEPSEEK_MODELS, GOOGLE_MODELS, MINIMAX_CN_MODELS, MINIMAX_MODELS, MISTRAL_MODELS,
  MOONSHOTAI_CN_MODELS, MOONSHOTAI_MODELS, OPENAI_MODELS, XAI_MODELS, XIAOMI_MODELS, ZAI_CODING_CN_MODELS, ZAI_MODELS,
]

/** Prices by the host name of the address and the model. Only the addresses of companies that make the models are here. */
const listed: ReadonlyMap<string, ReadonlyMap<string, Listed>> = new Map(catalogs.map((catalog) => {
  const models: readonly ListedModel[] = Object.values(catalog)
  // One without a price is one whose price is not known, not one that is free.
  const priced = models.filter(({ cost }) => cost.input > 0 && cost.output > 0)
  return [new URL(models[0]?.baseUrl ?? '').hostname, new Map(priced.map(({ id, cost }) => [id, cost]))]
}))

const names: ReadonlyMap<string, string> = new Map(catalogs.flatMap(catalog => (
  Object.values(catalog).map(({ id, name }: ListedModel) => [id, name] as const)
)))

const deepSeek = 'api.deepseek.com'
/** DeepSeek charges the whole price from 9 to 12 and from 14 to 18 on working days in Beijing, and half of it otherwise. */
const peakHours: ReadonlySet<number> = new Set([9, 10, 11, 14, 15, 16, 17])
const beijingOffsetMs = 8 * 60 * 60 * 1000

function isPeak(at: number): boolean {
  const beijing = new Date(at + beijingOffsetMs)
  const day = beijing.getUTCDay()
  const isWeekend = day === 0 || day === 6
  return peakHours.has(beijing.getUTCHours()) && !isWeekend && !isHoliday(beijing.toISOString().slice(0, 10))
}

function times(rate: Rate, factor: number): Rate {
  return {
    input: rate.input * factor, cacheRead: rate.cacheRead * factor, cacheWrite: rate.cacheWrite * factor, output: rate.output * factor,
  }
}

/** @param host Host name of the address a call went to.
 * @param modelId The model.
 * @param call When it was, and its tokens.
 * @returns The price of that call; undefined when it is not known.
 */
export function officialRate(host: string, modelId: string, call: CallTokens & { readonly at: number }): Rate | undefined {
  const cost = listed.get(host)?.get(modelId)
  if (cost === undefined) return undefined
  const asked = call.input + call.cacheRead + call.cacheWrite
  const tier = cost.tiers?.filter(({ inputTokensAbove }) => asked > inputTokensAbove).at(-1)
  return times(tier ?? cost, host === deepSeek && !isPeak(call.at) ? 0.5 : 1)
}

/** @param modelId A model.
 * @returns What its maker calls it, undefined when it is not listed.
 */
export function listedName(modelId: string): string | undefined {
  return names.get(modelId)
}

/** @param host Host name of an address.
 * @param modelId A model.
 * @returns Its listed price for an ordinary request, in the busy hours; undefined when it is not known.
 */
export function listedRate(host: string, modelId: string): Rate | undefined {
  const cost = listed.get(host)?.get(modelId)
  return cost && times(cost, 1)
}

/** @param host Host name of an address.
 * @returns Whether its listed prices are halved outside the busy hours.
 */
export function hasCheapHours(host: string): boolean {
  return host === deepSeek
}
