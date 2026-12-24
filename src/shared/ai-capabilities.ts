import type { AiLocalToolStatus, AiProviderConfig } from './ai-types'
import { DEFAULT_AI_PROCESSING_POLICY, type AiProcessingPolicy } from './ai-processing-policy'

export type AiCapabilityKey = 'text' | 'pdf' | 'office' | 'ocr' | 'archive' | 'media'
export interface AiCapability {
  key: AiCapabilityKey
  name: string
  state: 'builtin' | 'partial' | 'local' | 'configured' | 'missing' | 'checking'
  label: string
  description: string
  formats: string[]
}

/** A configured model is deliberately not presented as a tested capability. */
export function getAiCapabilities(provider: AiProviderConfig, tools: AiLocalToolStatus[] | null, policy: AiProcessingPolicy = DEFAULT_AI_PROCESSING_POLICY): AiCapability[] {
  const ready = (key: AiLocalToolStatus['key']) => tools?.some(tool => tool.key === key && tool.available && tool.ready === true) === true
  const visualConfigured = policy.allowModelFallback && Boolean(provider.model.trim() && provider.baseUrl.trim())
  const pdfRendererAvailable = tools?.some(tool => tool.key === 'pdftoppm' && tool.available) === true
  const pdfPageModelConfigured = pdfRendererAvailable && visualConfigured
  const wholePdfModelConfigured = !pdfRendererAvailable && visualConfigured && provider.type !== 'ollama'
  const transcriptionConfigured = policy.allowModelFallback && ['openai-compatible', 'openai-responses'].includes(provider.type)
    && Boolean(provider.baseUrl.trim() && provider.transcriptionModel.trim())
  const ocr = ready('tesseract')
  const pdfOcr = ocr && ready('pdftoppm')
  const legacyOffice = ready('libreoffice')
  const media = ready('whisper') && ready('ffmpeg')
  const embedded = tools?.some(tool => tool.key === 'ffmpeg' && tool.available && tool.subtitleAvailable) === true
  return [
    { key: 'text', name: '纯文本与表格', state: 'builtin', label: '开箱就能读', formats: ['TXT', 'MD', 'CSV', 'SRT'],
      description: '直接读纯文本、表格和字幕；文件太长时会告诉你截到哪里。' },
    { key: 'pdf', name: 'PDF 文档', state: pdfOcr ? 'local' : 'partial', label: pdfOcr ? '扫描件也能读' : '文字版直接读', formats: ['文字版 PDF', '扫描 PDF'],
      description: pdfOcr
        ? '文字版 PDF 按页直接读；扫描页用 pdftoppm + Tesseract 在本机认字，越清晰认得越准。'
        : pdfPageModelConfigured ? '文字版 PDF 直接读；扫描页先用 pdftoppm 转图片再交给当前 AI 帮忙认，需确认模型支持看图。'
          : wholePdfModelConfigured ? '文字版 PDF 直接读；没装转图工具时，仅纯扫描 PDF 会交给支持读 PDF 的模型帮忙认。'
            : policy.allowModelFallback ? '文字版 PDF 直接读；扫描页需要装 Tesseract + pdftoppm，或装 pdftoppm 后让看图模型帮忙认；没转图工具时，纯扫描件需要支持读 PDF 的模型。'
            : '文字版 PDF 直接读；扫描页要装 Tesseract 语言包和 pdftoppm（已关闭 AI 帮忙认图）。' },
    { key: 'office', name: 'Office 文档', state: legacyOffice ? 'local' : 'partial', label: legacyOffice ? '新旧都能读' : '新格式直接读', formats: ['DOCX / DOC', 'XLSX / XLS', 'PPTX / PPT'],
      description: legacyOffice
        ? '新版 Word/Excel/PPT 直接读内容；旧版 .doc/.xls/.ppt 通过本机 LibreOffice 转换后读取。'
        : '新版 DOCX、XLSX、PPTX 直接就能读；旧版 DOC、XLS、PPT 需要装一下 LibreOffice。' },
    { key: 'ocr', name: '图片认字（OCR）', state: ocr ? 'local' : visualConfigured ? 'configured' : tools === null ? 'checking' : 'missing',
      label: ocr ? '本机工具已装好' : visualConfigured ? '模型待验证' : tools === null ? '检查中' : '需要装工具', formats: ['PNG', 'JPG', 'WEBP'],
      description: ocr
        ? '本机 Tesseract 和语言包都已装好，可以直接认图；重要数字建议核对一下原图。'
        : visualConfigured ? '已配好 AI 模型，不过要确认它支持看图；也可以装本机 Tesseract 离线认图。'
          : policy.allowModelFallback ? '需要装本机 Tesseract 和语言包，或者配一个支持看图的 AI 模型。'
            : '需要装本机 Tesseract 和语言包（已关闭 AI 帮忙认图）。' },
    { key: 'archive', name: '压缩包', state: 'builtin', label: '开箱就能读', formats: ['ZIP', 'RAR', '7Z', 'TAR'],
      description: '能自动拆开压缩包读里面的文件，跳过或读不了的会标出来。' + (policy.useSemanticIndex ? '已开启语义找原文（需配好向量模型）。' : '目前按本地关键词找原文，语义找原文已关闭。') },
    { key: 'media', name: '音视频转文字', state: media ? 'local' : transcriptionConfigured ? 'configured' : 'partial',
      label: media ? '本机工具已装好' : transcriptionConfigured ? '云端转写待验证' : '有字幕直接读', formats: ['MP3', 'MP4', 'MKV'],
      description: media
        ? '有字幕先读字幕，没字幕就用本机 FFmpeg + Whisper 语音转文字；第一次用可能要等模型下载。'
        : transcriptionConfigured ? '有字幕先读字幕，没字幕走云端语音转文字（单文件上限 25 MB，需接口支持）。'
          : embedded ? '能读外挂字幕和视频自带字幕；没字幕想转文字要装本机 Whisper。' + (policy.allowModelFallback ? '也可以配云端转写模型。' : '已关闭 AI 帮忙转写。')
            : '能读同名外挂字幕；读视频内嵌字幕要装 FFmpeg，语音转文字要装本机 Whisper。' + (policy.allowModelFallback ? '也可以配云端转写模型。' : '已关闭 AI 帮忙转写。') },
  ]
}
