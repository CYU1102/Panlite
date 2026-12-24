import { describe, expect, it } from 'vitest'
import { AI_PROVIDER_PRESETS, findAiProviderPresetByBaseUrl } from './ai-provider-presets'

function assertHttpUrl(value: string): URL {
  const url = new URL(value)
  expect(['http:', 'https:']).toContain(url.protocol)
  return url
}

describe('AI provider presets', () => {
  it('only keeps the core常用 providers (DeepSeek, OpenAI, Gemini) with valid links', () => {
    const ids = AI_PROVIDER_PRESETS.map(preset => preset.id)
    expect(ids).toEqual(['deepseek', 'openai', 'gemini'])
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(preset.name.trim()).toBeTruthy()
      assertHttpUrl(preset.baseUrl)
      assertHttpUrl(preset.homepage)
      if (preset.apiKeyUrl) assertHttpUrl(preset.apiKeyUrl)
    }
  })

  it('uses HTTPS for every preset endpoint', () => {
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(new URL(preset.baseUrl).protocol).toBe('https:')
    }
  })

  it('finds presets by base url regardless of trailing slash and case', () => {
    expect(findAiProviderPresetByBaseUrl('https://api.deepseek.com/v1/', 'openai-compatible')?.id).toBe('deepseek')
    expect(findAiProviderPresetByBaseUrl('HTTPS://API.DEEPSEEK.COM/V1', 'openai-compatible')?.id).toBe('deepseek')
    expect(findAiProviderPresetByBaseUrl('https://api.openai.com/v1/', 'openai-compatible')?.id).toBe('openai')
    expect(findAiProviderPresetByBaseUrl('https://generativelanguage.googleapis.com/v1beta', 'gemini')?.id).toBe('gemini')
    expect(findAiProviderPresetByBaseUrl('https://api.deepseek.com/v1', 'ollama')).toBeNull()
    expect(findAiProviderPresetByBaseUrl('https://my-relay.example.com/v1', 'openai-compatible')).toBeNull()
  })

  it('lets users select available models without carrying guessed models into a preset', () => {
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(preset.defaultModel).toBe('')
      expect(preset.defaultTranscriptionModel).toBeUndefined()
      expect(preset.defaultEmbeddingModel).toBeUndefined()
    }
  })
})
