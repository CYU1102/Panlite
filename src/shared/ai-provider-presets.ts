import type { AiProviderType } from './ai-types'

export type AiProviderPresetGroup = 'intl' | 'cn' | 'local'

export interface AiProviderPreset {
  id: string
  name: string
  group: AiProviderPresetGroup
  type: AiProviderType
  baseUrl: string
  defaultModel: string
  defaultTranscriptionModel?: string
  defaultEmbeddingModel?: string
  homepage: string
  apiKeyUrl: string
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    group: 'cn',
    type: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: '',
    homepage: 'https://www.deepseek.com',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    group: 'intl',
    type: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: '',
    homepage: 'https://platform.openai.com',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    group: 'intl',
    type: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: '',
    homepage: 'https://ai.google.dev',
    apiKeyUrl: 'https://aistudio.google.com/apikey',
  },
]

export function findAiProviderPresetByBaseUrl(baseUrl: string, type: AiProviderType): AiProviderPreset | null {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase()
  return AI_PROVIDER_PRESETS.find(item => item.type === type && item.baseUrl.toLowerCase() === normalized) || null
}
