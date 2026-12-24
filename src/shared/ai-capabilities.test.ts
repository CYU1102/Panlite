import { describe, expect, it } from 'vitest'
import { getAiCapabilities } from './ai-capabilities'
import type { AiProviderConfig } from './ai-types'

const provider: AiProviderConfig = { id: 'test', name: 'test', type: 'openai-compatible', baseUrl: 'https://example.com/v1', model: '', transcriptionModel: '', embeddingModel: '', hasApiKey: false }
const allowFallback = { allowModelFallback: true, useSemanticIndex: false }
describe('file understanding capability truthfulness', () => {
  it('never claims optional capabilities work without tools or a configured model', () => {
    const cards = getAiCapabilities(provider, [])
    expect(cards.find(card => card.key === 'ocr')?.state).toBe('missing')
    expect(cards.find(card => card.key === 'office')?.label).toBe('新格式直接读')
    expect(cards.find(card => card.key === 'media')?.label).toBe('有字幕直接读')
    expect(cards.find(card => card.key === 'pdf')?.label).toBe('文字版直接读')
  })
  it('does not equate an executable or a chat model name with verified OCR', () => {
    expect(getAiCapabilities(provider, [{ key: 'tesseract', available: true, ready: false, name: 'OCR', message: '语言包缺失' }]).find(card => card.key === 'ocr')?.state).toBe('missing')
    const configured = getAiCapabilities({ ...provider, model: 'text-only-model' }, [], allowFallback)
    expect(configured.find(card => card.key === 'ocr')?.state).toBe('configured')
    expect(configured.find(card => card.key === 'ocr')?.label).toBe('模型待验证')
  })
  it('distinguishes PDF input and transcription from chat protocol support', () => {
    const cards = getAiCapabilities({ ...provider, type: 'ollama', model: 'vision-model', transcriptionModel: 'whisper' }, [], allowFallback)
    expect(cards.find(card => card.key === 'pdf')?.description).toContain('支持读 PDF')
    expect(cards.find(card => card.key === 'media')?.state).toBe('partial')
    expect(getAiCapabilities({ ...provider, transcriptionModel: 'transcribe' }, [], allowFallback).find(card => card.key === 'media')?.state).toBe('configured')
  })
  it('requires both audio extraction and a ready Whisper before reporting local transcription', () => {
    const tools = [{ key: 'whisper' as const, name: 'Whisper', available: true, ready: true, message: '' }]
    expect(getAiCapabilities(provider, tools).find(card => card.key === 'media')?.state).toBe('partial')
    expect(getAiCapabilities(provider, [...tools, { key: 'ffmpeg', name: 'FFmpeg', available: true, ready: true, message: '' }]).find(card => card.key === 'media')?.state).toBe('local')
  })
  it('keeps model-based extraction and semantic indexing off by default even with configured models', () => {
    const cards = getAiCapabilities({ ...provider, model: 'vision', transcriptionModel: 'speech', embeddingModel: 'embedding' }, [])
    expect(cards.find(card => card.key === 'ocr')?.state).toBe('missing')
    expect(cards.find(card => card.key === 'media')?.state).toBe('partial')
    for (const key of ['ocr', 'pdf']) expect(cards.find(card => card.key === key)?.description).toContain('已关闭 AI 帮忙认图')
    expect(cards.find(card => card.key === 'media')?.description).toContain('已关闭 AI 帮忙转写')
    expect(cards.find(card => card.key === 'archive')?.description).toContain('本地关键词找原文')
    expect(getAiCapabilities(provider, [], { ...allowFallback, useSemanticIndex: true }).find(card => card.key === 'archive')?.description).toContain('已开启语义找原文')
  })
  it('requires both a ready PDF renderer and the selected OCR languages before reporting local PDF OCR', () => {
    const tesseract = { key: 'tesseract' as const, available: true, ready: true, name: 'OCR', message: '' }
    const pdftoppm = { key: 'pdftoppm' as const, available: true, ready: true, name: 'PDF', message: '' }
    expect(getAiCapabilities(provider, [tesseract]).find(card => card.key === 'pdf')?.state).toBe('partial')
    expect(getAiCapabilities(provider, [pdftoppm, { ...tesseract, ready: false }]).find(card => card.key === 'pdf')?.state).toBe('partial')
    const pdf = getAiCapabilities(provider, [pdftoppm, tesseract]).find(card => card.key === 'pdf')!
    expect(pdf.state).toBe('local')
    expect(pdf.description).toContain('pdftoppm + Tesseract 在本机认字')
  })
  it('describes page-image fallback for an available renderer even when Tesseract is missing and the model uses Ollama', () => {
    const renderer = { key: 'pdftoppm' as const, available: true, ready: false, name: 'PDF', message: '缺少 Tesseract' }
    const ollama = { ...provider, type: 'ollama' as const, model: 'image-model' }
    const pdf = getAiCapabilities(ollama, [renderer], allowFallback).find(card => card.key === 'pdf')!
    expect(pdf.state).toBe('partial')
    expect(pdf.description).toContain('pdftoppm 转图片')
    expect(pdf.description).toContain('模型支持看图')
    expect(pdf.description).not.toContain('支持读 PDF')
    expect(getAiCapabilities(ollama, [renderer]).find(card => card.key === 'pdf')?.description).toContain('已关闭 AI 帮忙认图')
  })
  it('limits whole-PDF model fallback to pure scans without a renderer and a non-Ollama provider', () => {
    const configured = { ...provider, model: 'file-model' }
    const pdf = getAiCapabilities(configured, [], allowFallback).find(card => card.key === 'pdf')!
    expect(pdf.description).toContain('仅纯扫描 PDF')
    expect(pdf.description).toContain('支持读 PDF')
    const ollama = getAiCapabilities({ ...configured, type: 'ollama' }, [], allowFallback).find(card => card.key === 'pdf')!
    expect(ollama.description).toContain('装 pdftoppm 后让看图模型帮忙认')
    expect(ollama.description).not.toContain('仅纯扫描 PDF 会交给')
  })
})
