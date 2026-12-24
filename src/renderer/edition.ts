import type { Platform } from '@shared/types'

// 普通版特性开关：与毕设版保持唯一的 UI 差异边界
export interface EditionFeatures {
  readonly resourceSearch: boolean
  readonly automationRules: boolean
  readonly fileBackups: boolean
  readonly backupRestore: boolean
  readonly inlineLogin: boolean
}

export const EDITION_NAME = 'standard' as const

export const EDITION_PLATFORMS: readonly Platform[] = ['quark', 'baidu', 'uc', 'xunlei', 'webdav', 'aliyun', 'pan123', 'aliyun_web']

export const EDITION_FEATURES: EditionFeatures = {
  resourceSearch: true,
  automationRules: true,
  fileBackups: true,
  backupRestore: true,
  inlineLogin: true,
}
