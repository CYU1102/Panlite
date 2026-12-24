import { describe, expect, it } from 'vitest'
import type { FileItem } from './types'
import { matchesFileSearchFilters } from './file-search'
import {
  addGlobalSearchHistory,
  upsertSavedGlobalSearch,
  type GlobalSearchHistoryEntry,
} from './global-search'

const account = { id: 'baidu-a', platform: 'baidu' } as const

function file(name: string, size = 10, updatedAt = 100): FileItem {
  return {
    id: `${account.id}-${name}`,
    parentId: '0',
    name,
    isDir: false,
    size,
    createdAt: updatedAt,
    updatedAt,
    platform: account.platform,
    accountId: account.id,
  }
}

describe('global search filters', () => {
  it('filters by category, size and update time', () => {
    const target = file('movie.MP4', 200, 500)
    expect(matchesFileSearchFilters(target, {
      fileTypes: ['video'],
      minSize: 100,
      maxSize: 300,
      dateFrom: 400,
      dateTo: 600,
    })).toBe(true)
    expect(matchesFileSearchFilters(target, { fileTypes: ['image'] })).toBe(false)
    expect(matchesFileSearchFilters(target, { maxSize: 100 })).toBe(false)
  })
})

describe('global search collections', () => {
  it('deduplicates equivalent history and keeps the newest entry', () => {
    const oldEntry: GlobalSearchHistoryEntry = {
      id: 'old',
      query: { keyword: '报告', filters: { platforms: ['baidu'] } },
      resultCount: 1,
      failureCount: 0,
      createdAt: 1,
    }
    const newEntry = { ...oldEntry, id: 'new', resultCount: 3, createdAt: 2 }
    expect(addGlobalSearchHistory([oldEntry], newEntry)).toEqual([newEntry])
  })

  it('updates a saved condition by id and normalizes its name', () => {
    const saved = upsertSavedGlobalSearch([], {
      id: 'daily',
      name: ' 每日报告 ',
      query: { keyword: ' report ', filters: {} },
      createdAt: 1,
      updatedAt: 2,
    })
    expect(saved[0].name).toBe('每日报告')
    expect(saved[0].query.keyword).toBe('report')
    expect(() => upsertSavedGlobalSearch(saved, { ...saved[0], name: ' ' })).toThrow('名称不能为空')
  })
})
