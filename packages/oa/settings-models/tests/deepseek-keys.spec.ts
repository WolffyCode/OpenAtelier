/** The settings the page takes for known are the ones the adapters take, also after those change. */
import { expect, it } from 'vitest'
import { Config as OwnConfig } from '@deepseek-ai/dsh-llm-deepseek'
import { ProviderConfig } from '../../../llm/llm-pi-ai/src/config.ts'
import { OWN_PROVIDER_KEYS, PROVIDER_KEYS } from '../src/deepseek-keys.ts'

it('knows every setting the adapters of DeepSeek’s agent take', () => {
  const keysOf = (schema: { readonly dict?: object | undefined }) => Object.keys(schema.dict ?? {}).filter(key => key !== 'provider').toSorted()
  expect([...PROVIDER_KEYS].toSorted()).toEqual(keysOf(ProviderConfig))
  expect([...OWN_PROVIDER_KEYS].toSorted()).toEqual(keysOf(OwnConfig))
})
