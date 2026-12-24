import { markRaw, type Component } from 'vue'
import {
  Activity, ArchiveRestore, ArrowRightLeft, ClipboardCheck, Compass,
  Download, FolderOpen, HardDrive, History, Library, Link2, PieChart,
  Search, Settings, Share2, ShieldCheck, Sparkles, Users, Workflow, ListChecks,
} from 'lucide-vue-next'
import { EDITION_FEATURES, type EditionFeatures } from './edition'

export type EditionFeatureKey = keyof EditionFeatures

export interface NavItem {
  path: string
  label: string
  keywords: string[]
  icon: Component
  feature?: EditionFeatureKey
  badgeKey?: 'activeTasks'
}

export interface NavGroup {
  id: string
  label: string
  defaultCollapsed?: boolean
  items: NavItem[]
}

const RAW_GROUPS: NavGroup[] = [
  {
    id: 'workspace',
    label: '核心工作区',
    items: [
      { path: '/files', label: '文件管理', keywords: ['wj', 'files', '网盘', '浏览'], icon: markRaw(FolderOpen) },
      { path: '/file-catalog', label: '本地目录', keywords: ['ml', 'catalog', '索引', '统一目录'], icon: markRaw(Library) },
      { path: '/global-search', label: '全局搜索', keywords: ['ss', 'search', '跨账号'], icon: markRaw(Search) },
      { path: '/resource-search', label: '资源搜索', keywords: ['zy', 'resource', '找资源'], icon: markRaw(Compass), feature: 'resourceSearch' },
      { path: '/ai-workspace', label: 'AI 工作台', keywords: ['ai', '问答', '知识库'], icon: markRaw(Sparkles) },
    ],
  },
  {
    id: 'transfers',
    label: '传输与迁移',
    items: [
      { path: '/tasks', label: '任务中心', keywords: ['rw', 'tasks', '日志', '队列'], icon: markRaw(Activity), badgeKey: 'activeTasks' },
      { path: '/cloud-transfer', label: '云端迁移', keywords: ['qy', 'cloud', '跨网盘'], icon: markRaw(ArrowRightLeft) },
      { path: '/transfer-plans', label: '迁移计划', keywords: ['jh', 'plan', '对比', '清单'], icon: markRaw(ClipboardCheck) },
      { path: '/automation-rules', label: '定时自动化', keywords: ['zdh', 'rule', '定时', '自动化规则'], icon: markRaw(Workflow), feature: 'automationRules' },
    ],
  },
  {
    id: 'sharing',
    label: '分享与记录',
    defaultCollapsed: true,
    items: [
      { path: '/batch-transfer', label: '批量转存', keywords: ['zc', 'transfer', '链接'], icon: markRaw(Download) },
      { path: '/batch-share', label: '批量分享', keywords: ['fx', 'share', '创建分享'], icon: markRaw(Share2) },
      { path: '/share-links', label: '分享管理', keywords: ['lj', 'links', '外链'], icon: markRaw(Link2) },
      { path: '/transfer-records', label: '转存记录', keywords: ['jl', 'records', '历史'], icon: markRaw(ListChecks) },
    ],
  },
  {
    id: 'storage',
    label: '存储与保护',
    items: [
      { path: '/dashboard', label: '存储概览', keywords: ['cc', 'dashboard', '容量', '配额'], icon: markRaw(HardDrive) },
      { path: '/storage-analysis', label: '空间清理', keywords: ['ql', 'analysis', '重复', '大文件'], icon: markRaw(PieChart) },
      { path: '/file-backups', label: '版本备份', keywords: ['bf', 'backup', '版本'], icon: markRaw(History), feature: 'fileBackups' },
    ],
  },
]

const RAW_MANAGEMENT: NavItem[] = [
  { path: '/accounts', label: '账号管理', keywords: ['zh', 'accounts', '登录'], icon: markRaw(Users) },
  { path: '/backup-restore', label: '备份恢复', keywords: ['hf', 'restore', '快照'], icon: markRaw(ArchiveRestore), feature: 'backupRestore' },
  { path: '/security', label: '安全中心', keywords: ['aq', 'security', '应用锁'], icon: markRaw(ShieldCheck) },
  { path: '/settings', label: '设置', keywords: ['sz', 'settings', '偏好'], icon: markRaw(Settings) },
]

function isEnabled(item: NavItem): boolean {
  return !item.feature || EDITION_FEATURES[item.feature]
}

export const NAV_GROUPS: NavGroup[] = RAW_GROUPS
  .map(group => ({ ...group, items: group.items.filter(isEnabled) }))
  .filter(group => group.items.length > 0)

export const MANAGEMENT_ITEMS: NavItem[] = RAW_MANAGEMENT.filter(isEnabled)

export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_GROUPS.flatMap(group => group.items),
  ...MANAGEMENT_ITEMS,
]

export const PAGE_LABELS: Record<string, string> = Object.fromEntries(
  ALL_NAV_ITEMS.map(item => [item.path, item.label]),
)
