import type { FileItem, FileListResult, SearchResult } from './types'

export interface FileSearchFilters {
  minSize?: number
  maxSize?: number
  fileTypes?: string[]
  dateFrom?: number
  dateTo?: number
}

export interface FileSearchOptions extends FileSearchFilters {
  useCache?: boolean
}

type FileIpcFailure = { success: false; error: string }

export type FileListResponse = FileIpcFailure | FileListResult & {
  success: true
  cached: boolean
  cacheTime?: number
  offlineReason?: string
}

export type FileSearchResponse = FileIpcFailure | SearchResult & {
  success: true
  fromCache: boolean
}

const TYPE_EXTENSIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['video', new Set(['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm'])],
  ['audio', new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'wma'])],
  ['image', new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'])],
  ['document', new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md'])],
  ['archive', new Set(['zip', 'rar', '7z', 'tar', 'gz'])],
])

export function matchesFileSearchFilters(file: FileItem, filters: FileSearchFilters): boolean {
  if (filters.minSize !== undefined && file.size < filters.minSize) return false
  if (filters.maxSize !== undefined && file.size > filters.maxSize) return false
  if (filters.dateFrom !== undefined && file.updatedAt < filters.dateFrom) return false
  if (filters.dateTo !== undefined && file.updatedAt > filters.dateTo) return false
  if (!filters.fileTypes?.length) return true
  if (file.isDir) return filters.fileTypes.includes('folder')
  const dot = file.name.lastIndexOf('.')
  const extension = dot < 0 ? '' : file.name.slice(dot + 1).toLowerCase()
  return filters.fileTypes.some(type => TYPE_EXTENSIONS.get(type)?.has(extension) ?? type.toLowerCase() === extension)
}
