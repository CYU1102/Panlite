<template>

 <div class="batch-transfer">

 <!-- Page header -->

 <div class="page-header pl-page-heading">

 <div class="header-info">

 <div class="header-icon">

 <ArrowDownToLine :size="20" :stroke-width="1.5" />

 </div>

 <div>

 <h2>批量转存</h2>

 <p>粘贴分享链接，选择目标目录，快速保存到自己的网盘</p>

 </div>

 </div>

 </div>

 <div class="workflow-steps" aria-label="批量转存流程">

 <div class="workflow-step" :class="{ complete: !!selectedAccountId, active: !selectedAccountId }">

 <span class="step-index">1</span>

 <span class="step-copy"><strong>选择账号</strong><small>{{ selectedAccountId ? '账号已就绪' : '选择保存账号' }}</small></span>

 </div>

 <span class="step-line" :class="{ complete: !!selectedAccountId }" />

 <div class="workflow-step" :class="{ complete: validLinks.length > 0, active: !!selectedAccountId && validLinks.length === 0 }">

 <span class="step-index">2</span>

 <span class="step-copy"><strong>粘贴链接</strong><small>{{ validLinks.length ? `${validLinks.length} 个可转存` : '自动识别与去重' }}</small></span>

 </div>

 <span class="step-line" :class="{ complete: validLinks.length > 0 }" />

 <div class="workflow-step" :class="{ active: validLinks.length > 0 }">

 <span class="step-index">3</span>

 <span class="step-copy"><strong>确认转存</strong><small>选择目录并提交</small></span>

 </div>

 </div>

 <div class="transfer-body">

 <!-- Left: links input -->

 <div class="panel links-panel">

 <div class="panel-heading">

 <div class="panel-step">01</div>

 <div><div class="panel-title">账号与分享链接</div><p class="panel-hint">每行一个链接，支持自动识别平台和提取码</p></div>

 <span v-if="validLinks.length" class="selection-count">{{ validLinks.length }} 个有效</span>

 </div>

 <!-- Account selector -->

 <div class="account-bar">

 <el-select v-model="platform" style="width: 120px">

 <el-option label="夸克网盘" value="quark" />

 <el-option label="百度网盘" value="baidu" />

 <el-option label="UC网盘" value="uc" />

 <el-option label="迅雷网盘" value="xunlei" />

 <el-option label="阿里云盘·网页版" value="aliyun_web" />

 </el-select>

 <el-select

 v-model="selectedAccountId"

 placeholder="选择账号"

 style="flex: 1"

 filterable

 size="default"

 >

 <el-option

 v-for="acc in filteredAccounts"

 :key="acc.id"

 :label="acc.nickname || acc.id"

 :value="acc.id"

 />

 </el-select>

 </div>

 <el-alert

 v-if="needsCookieHint"

 title="登录方式提示"

 description="百度网盘转存需要 Cookie 方式登录（OAuth 不支持）。迅雷需要 Token 方式登录。"

 type="warning"

 :closable="false"

 show-icon

 style="margin-bottom: 8px"

 />

 <div class="textarea-wrap">

 <el-input

 ref="textareaRef"

 v-model="bulkText"

 type="textarea"

 :rows="10"

 placeholder="每行一个链接，例如：&#10;https://pan.quark.cn/s/xxxxx 提取码: abcd"

 @paste="onPaste"

 />

 </div>

 <div class="link-stats" v-if="parsedLinks.length > 0">

 <span class="stat-valid">

 <CheckCircle2 :size="12" />

 {{ validLinks.length }} 个有效链接 </span>

 <span v-if="filteredOutCount > 0" class="stat-dup">

 <AlertTriangle :size="12" />

 已过滤 {{ filteredOutCount }} 个其他平台链接 </span>

 <span v-if="duplicateCount > 0" class="stat-dup">

 <AlertTriangle :size="12" />

 {{ duplicateCount }} 个重复 </span>

 <span v-if="invalidCount > 0" class="stat-invalid">

 <XCircle :size="12" />

 {{ invalidCount }} 个无效 </span>

 </div>

 <!-- Parsed link preview -->

 <div v-if="parsedLinks.length > 0" class="preview-list">

 <div

 v-for="(link, i) in parsedLinks.slice(0, 20)"

 :key="i"

 class="preview-item"

 :class="{ invalid: !link.valid, dup: link.isDuplicate }"

 >

 <span class="preview-platform">{{ link.platform }}</span>

 <span class="preview-url">{{ link.url }}</span>

 <span v-if="link.password" class="preview-pwd">提取码: {{ link.password }}</span>

 <span v-if="link.isDuplicate" class="preview-tag dup">重复</span>

 <span v-if="!link.valid" class="preview-tag invalid">无效</span>

 </div>

 <p v-if="parsedLinks.length > 20" class="preview-more">... {{ parsedLinks.length - 20 }} </p>

 </div>

 </div>

 <!-- Right: directory picker -->

 <div class="panel dir-panel">

 <div class="panel-heading">

 <div class="panel-step">02</div>

 <div><div class="panel-title">选择目标目录</div><p class="panel-hint">当前目录将作为全部链接的保存位置</p></div>

 </div>

 <div v-if="!selectedAccountId" class="dir-empty">

 <span class="empty-icon"><FolderOpen :size="28" :stroke-width="1.4" /></span>

 <strong>等待账号选择</strong>

 <p>选择账号后即可浏览目标目录</p>

 </div>

 <template v-else>

 <!-- Breadcrumb navigation -->

 <div class="folder-nav">

 <div class="folder-breadcrumb">

 <template v-for="(item, index) in navStack" :key="item.id">

 <ChevronRight v-if="index > 0" class="crumb-sep" :size="12" />

 <span

 class="crumb"

 :class="{ active: index === navStack.length - 1 }"

 @click="onBreadcrumbClick(index)"

 >

 {{ item.name }}

 </span>

 </template>

            </div>

            <button

              class="nav-btn"

              :disabled="navStack.length <= 1"

              @click="onGoBack"

              title="返回上级"

            >

              <ArrowLeft :size="14" />

            </button>

          </div>



          <!-- Folder list -->

          <div class="folder-list" v-loading="loadingFolders">

            <div v-if="folders.length === 0 && !loadingFolders" class="folder-empty">

              <FolderOpen :size="24" :stroke-width="1" />

              <span>暂无文件夹</span>

            </div>

            <div

              v-for="folder in folders"

              :key="folder.id"

              class="folder-item"

              @click="onFolderClick(folder)"

            >

              <FolderOpen :size="16" :stroke-width="1.5" />

              <span class="folder-name">{{ folder.name }}</span>

              <ChevronRight :size="14" class="folder-arrow" />

            </div>

          </div>



          <div class="target-info">

            <span>保存到</span><strong>{{ currentFolder.name }}</strong><span class="target-ready">已选择</span>

          </div>

        </template>

      </div>

    </div>



    <!-- Options bar -->
    <div class="options-bar">
      <div class="options-heading"><span class="panel-step">03</span><div><strong>任务选项</strong><small>提交前检查本次转存行为</small></div></div>
      <label class="option-card" :class="{ selected: autoShare }"><el-checkbox v-model="autoShare" /><span><strong>转存后自动分享</strong><small>完成后继续创建分享链接</small></span></label>
      <label class="option-card" :class="{ selected: verifyFirst }"><el-checkbox v-model="verifyFirst" /><span><strong>转存前检测链接</strong><small>自动跳过检测到的失效链接</small></span></label>
      <el-button
        class="verify-button"
        size="small"
        @click="onVerifyLinks"
        :loading="verifying"
        :disabled="submitting || !validLinks.length || !selectedAccountId"
      >
        <ShieldCheck :size="14" style="margin-right: 4px" />
        检测链接
      </el-button>
    </div>

    <!-- Submit bar -->

    <div class="submit-bar">

      <div class="submit-info">

        <template v-if="validLinks.length > 0 && selectedAccountId">

          将转存 <strong>{{ validLinks.length }}</strong> 个链接到

          <strong>{{ currentFolder.name }}</strong>
          <template v-if="autoShare">，转存后自动分享</template>
          <template v-if="verifyFirst">，无效链接将跳过</template>

        </template>

        <template v-else>

          <span class="submit-state-dot" />

          {{ !selectedAccountId ? '请选择保存账号以开始' : '请粘贴至少一个当前平台的有效链接' }}

        </template>

      </div>

      <el-button

        type="primary"

        size="large"

        @click="onSubmit"

        :loading="submitting"

        :disabled="verifying || !validLinks.length || !selectedAccountId"

      >

        <ArrowDownToLine :size="16" style="margin-right: 6px" />
        开始转存
      </el-button>
    </div>


      <ShareSubscriptionsPanel
        :account-id="selectedAccountId"
        :platform="platform"
        :links="transferLinks"
        :target-dir-id="currentFolder.id"
        :target-dir-path="'/' + navStack.slice(1).map(item => item.name).join('/')"
      />

  </div>

</template>



<script setup lang="ts">

import { ref, computed, watch, onMounted, nextTick } from 'vue'

import { useRoute, useRouter } from 'vue-router'

import { ElMessage } from 'element-plus/es/components/message/index.mjs'

import {

  ArrowDownToLine, CheckCircle2, AlertTriangle, XCircle,

  FolderOpen, ChevronRight, ArrowLeft, ShieldCheck,

} from 'lucide-vue-next'

import { electronApi } from '../api/ipc'
import ShareSubscriptionsPanel from '../components/ShareSubscriptionsPanel.vue'

import { useBatchSubmission } from '../composables/useBatchSubmission'
import { useDirectoryBrowser } from '../composables/useDirectoryBrowser'
import { useAccountStore } from '../stores/account'

import { detectShareLinks, formatShareLinkLine } from '@shared/share-link'
import type { TransferLinkInput } from '@shared/types'



const accountStore = useAccountStore()

const route = useRoute()

const router = useRouter()



const platform = ref<'quark' | 'baidu' | 'uc' | 'xunlei' | 'aliyun_web'>('quark')

const selectedAccountId = ref('')

const bulkText = ref('')

const { submitting, submit } = useBatchSubmission('转存')

const autoShare = ref(false)

const verifyFirst = ref(false)

const verifying = ref(false)
const verifiedInvalidUrls = ref(new Set<string>())



const filteredAccounts = computed(() =>

  accountStore.getAccountsByPlatform(platform.value),

)



const needsCookieHint = computed(() => {

  const acc = filteredAccounts.value.find((a) => a.id === selectedAccountId.value)

  if (!acc) return false

  // 百度 OAuth 登录不支持分享/转存，需要 Cookie
  if (platform.value === 'baidu' && acc.loginType === 'oauth') return true

  // 迅雷需要官方授权 Token（OAuth 浏览器登录或手动 Refresh Token）
  if (platform.value === 'xunlei' && !['token', 'oauth'].includes(acc.loginType)) return true

  return false

})



// Auto-select first account

watch(filteredAccounts, (accs) => {

  if (!accs.find((a) => a.id === selectedAccountId.value)) {

    selectedAccountId.value = accs[0]?.id || ''

  }

}, { immediate: true })



// ---- Link parsing ----



interface ParsedLink {

  line: string

  url: string

  password: string | null

  platform: string

  valid: boolean

  isDuplicate: boolean

}



function cleanPastedText(text: string): string {
  return detectShareLinks(text).filter(hit => hit.platform === platform.value).map(formatShareLinkLine).join('\n')
}

function onPaste(e: ClipboardEvent) {

  e.preventDefault()

  const pasted = e.clipboardData?.getData('text') || ''

  const cleaned = cleanPastedText(pasted)



  // Insert cleaned text at cursor position

  const textarea = textareaRef.value?.$el?.querySelector('textarea') as HTMLTextAreaElement | null

  if (textarea) {

    const start = textarea.selectionStart

    const end = textarea.selectionEnd

    const before = bulkText.value.substring(0, start)

    const after = bulkText.value.substring(end)

    bulkText.value = before + cleaned + after

  } else {

    bulkText.value += cleaned

  }

}



function parseLink(line: string): ParsedLink | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const hit = detectShareLinks(trimmed)[0]
  if (!hit) return { line, url: trimmed, password: null, platform: 'unknown', valid: false, isDuplicate: false }
  return { ...hit, line, password: hit.password || null, valid: !verifiedInvalidUrls.value.has(hit.url), isDuplicate: false }
}

const parsedLinks = computed<ParsedLink[]>(() => {

  const lines = bulkText.value.split('\n')

  const seen = new Set<string>()

  const result: ParsedLink[] = []



  for (const line of lines) {

    const parsed = parseLink(line)

    if (!parsed) continue

    const key = parsed.url

    if (seen.has(key)) {

      parsed.isDuplicate = true

    } else {

      seen.add(key)

    }

    result.push(parsed)

  }

  return result

})



// 根据选择的平台过滤链接（只保留匹配当前平台的链接）
const validLinks = computed(() =>

  parsedLinks.value.filter((l) => l.valid && !l.isDuplicate && l.platform === platform.value),

)

// 被过滤掉的其他平台链接数量
const filteredOutCount = computed(() =>
  parsedLinks.value.filter((l) => l.valid && !l.isDuplicate && l.platform !== platform.value).length,
)



const duplicateCount = computed(() =>

  parsedLinks.value.filter((l) => l.isDuplicate).length,

)



const invalidCount = computed(() =>

  parsedLinks.value.filter((l) => !l.valid).length,

)



const {
  navStack, currentFolder, entries: folders, loading: loadingFolders,
  enterDirectory: onFolderClick, goToBreadcrumb: onBreadcrumbClick, goBack: onGoBack,
} = useDirectoryBrowser(selectedAccountId, { selectEntries: files => files.filter(file => file.isDir) })

const textareaRef = ref()
watch([bulkText, selectedAccountId], () => { verifiedInvalidUrls.value = new Set() }, { flush: 'sync' })

const transferLinks = computed(() => validLinks.value.map(({ url, password }) => ({ url, password: password || undefined })))

interface TransferDraft {
  accountId: string
  text: string
  links: TransferLinkInput[]
}

function readTransferDraft(): TransferDraft | undefined {
  const accountId = selectedAccountId.value
  const links = transferLinks.value
  if (accountId && links.length) return { accountId, links, text: bulkText.value }
}

function isCurrentDraft(draft: TransferDraft) {
  return draft.accountId === selectedAccountId.value && draft.text === bulkText.value
}

async function verifyLinks(draft: TransferDraft) {
  const result = await electronApi.linkVerify(draft.accountId, draft.links)
  if (!result.success || !result.results) throw new Error(result.error || '检测失败')

  const validUrls = new Set(result.results.filter(item => item.valid).map(item => item.url))
  if (isCurrentDraft(draft)) {
    for (const { url } of draft.links) if (!validUrls.has(url)) verifiedInvalidUrls.value.add(url)
  }
  return draft.links.filter(item => validUrls.has(item.url))
}

async function onVerifyLinks() {
  const draft = readTransferDraft()
  if (!draft || verifying.value || submitting.value) return
  verifying.value = true
  try {
    const verified = await verifyLinks(draft)
    if (!isCurrentDraft(draft)) return
    const invalid = draft.links.length - verified.length
    if (invalid) ElMessage.warning(`${verified.length} 个有效，${invalid} 个无效`)
    else ElMessage.success(`全部 ${verified.length} 个链接有效`)
  } catch (error) {
    if (isCurrentDraft(draft)) ElMessage.error('检测失败: ' + String(error))
  } finally {
    verifying.value = false
  }
}

async function onSubmit() {
  const draft = readTransferDraft()
  if (!draft || verifying.value) return
  const folder = currentFolder.value
  const options = autoShare.value ? { autoShare: true } : undefined
  const verifyBeforeTransfer = verifyFirst.value
  const [accepted] = await submit(async () => {
    const links = verifyBeforeTransfer ? await verifyLinks(draft) : draft.links
    if (links.length) return [links]
    ElMessage.warning('检测后没有可转存的有效链接')
    return []
  }, links => electronApi.batchTransfer(
    draft.accountId, links,
    folder.id === '0' ? undefined : folder.id,
    folder.id === '0' ? undefined : folder.name,
    options,
  ), ([links]) => {
    const skipped = draft.links.length - links.length
    return `（${links.length} 个链接${skipped ? `，跳过 ${skipped} 个无效链接` : ''}）`
  })

  if (accepted && isCurrentDraft(draft)) {
    const urls = new Set(accepted.map(link => link.url))
    const invalid = verifiedInvalidUrls.value
    bulkText.value = parsedLinks.value.filter(link => !urls.has(link.url)).map(link => link.line).join('\n')
    // Keep the verification marks for links still in the draft.
    verifiedInvalidUrls.value = invalid
  }
}

onMounted(async () => {
  await accountStore.fetchAccounts()
  await applyClipboardPrefill()
})

// 剪贴板监听转存入口：从 /batch-transfer?share=<原始文本> 预填链接
async function applyClipboardPrefill() {

  const shared = route.query.share

  if (typeof shared !== 'string' || !shared.trim()) return

  const hits = detectShareLinks(shared)

  if (!hits.length) return

  platform.value = hits[0].platform

  await nextTick()

  bulkText.value = hits.map(formatShareLinkLine).join('\n')

  const preselect = accountStore.getAccountsByPlatform(platform.value)[0]

  if (preselect) selectedAccountId.value = preselect.id

  void router.replace({ path: '/batch-transfer' })

  ElMessage.success(`已从剪贴板填入 ${hits.length} 条${platformLabel(platform.value)}链接`)

}

function platformLabel(value: 'quark' | 'baidu' | 'uc' | 'xunlei' | 'aliyun_web'): string {

  return ({ quark: '夸克', baidu: '百度', uc: 'UC', xunlei: '迅雷', aliyun_web: '阿里云盘·网页版' } as const)[value]

}

</script>



<style scoped>

.subscription-card {

  margin-top: 18px;

  padding: 14px;

  border: 1px solid var(--pl-border);

  border-radius: var(--pl-radius-card, 12px);

  background: var(--pl-surface-subtle);

}

.subscription-header { display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px; }

.subscription-hint { color: var(--pl-text-muted); font-size: var(--pl-font-xs); }

.subscription-actions { display: flex; gap: 8px; margin-bottom: 10px; }

.subscription-list { display: flex; flex-direction: column; gap: 6px; }

.subscription-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid var(--pl-border); border-radius: 10px; background: var(--pl-surface); }

.subscription-item-main { display: flex; flex-direction: column; min-width: 0; }

.subscription-item-main strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }

.subscription-item-main small { color: var(--pl-text-muted); font-size: var(--pl-font-xs); }

.subscription-item-actions { display: flex; align-items: center; flex-shrink: 0; }

.subscription-empty { color: var(--pl-text-muted); font-size: var(--pl-font-xs); }

.batch-transfer {

  min-height: 100%;

  padding-bottom: 20px;

  display: flex;

  flex-direction: column;

  gap: 16px;

}



/* ── Page header ── */

.page-header {

  display: flex;

  align-items: center;

  padding: 20px 24px;

  background: var(--pl-surface);

  border-radius: 12px;

  border: 1px solid var(--pl-border);

}



.header-info {

  display: flex;

  align-items: center;

  gap: 12px;

}



.header-icon {

  width: 40px;

  height: 40px;

  border-radius: 10px;

  background: var(--pl-platform-aliyun-soft);

  color: var(--pl-platform-aliyun);

  display: flex;

  align-items: center;

  justify-content: center;

}



.header-info h2 {

  font-size: 16px;

  font-weight: 700;

  color: var(--pl-text);

  margin-bottom: 2px;

}



.header-info p {

  font-size: 12px;

  color: var(--pl-text-muted);

}



/* ── Body ── */

.transfer-body {

  flex: 1 0 auto;

  display: flex;

  gap: 16px;

  min-height: 360px;

}



.panel {

  flex: 1;

  background: var(--pl-surface);

  border-radius: 12px;

  border: 1px solid var(--pl-border);

  padding: 16px;

  display: flex;

  flex-direction: column;

  gap: 12px;

}



.panel-title {

  font-size: 13px;

  font-weight: 600;

  color: var(--pl-text);

}



/* ── Account bar ── */

.account-bar {

  display: flex;

  align-items: center;

  gap: 8px;

}



/* ── Textarea ── */

.textarea-wrap {

  flex: 1;

  min-height: 0;

}

.textarea-wrap :deep(.el-textarea) {

  height: 100%;

}

.textarea-wrap :deep(.el-textarea__inner) {

  height: 100% !important;

  resize: none;

  font-size: 13px;

  font-family: 'Cascadia Code', 'Fira Code', monospace;

}



/* ── Link stats ── */

.link-stats {

  display: flex;

  gap: 12px;

  font-size: 12px;

}



.stat-valid {

  display: flex;

  align-items: center;

  gap: 4px;

  color: var(--pl-success);

}



.stat-dup {

  display: flex;

  align-items: center;

  gap: 4px;

  color: var(--pl-warning);

}



.stat-invalid {

  display: flex;

  align-items: center;

  gap: 4px;

  color: var(--pl-danger);

}



/* ── Preview ── */

.preview-list {

  max-height: 180px;

  overflow-y: auto;

  background: var(--pl-surface-subtle);

  border-radius: 8px;

  padding: 8px;

  display: flex;

  flex-direction: column;

  gap: 4px;

}



.preview-item {

  display: flex;

  align-items: center;

  gap: 8px;

  font-size: 12px;

  color: var(--pl-text);

  padding: 4px 8px;

  border-radius: 4px;

  background: var(--pl-surface);

}



.preview-item.invalid {

  background: var(--pl-danger-soft);

  color: var(--pl-danger);

}



.preview-item.dup {

  background: var(--pl-surface);

  color: var(--pl-warning);

}



.preview-platform {

  display: inline-block;

  padding: 1px 6px;

  border-radius: 3px;

  font-size: var(--pl-font-xs);

  font-weight: 600;

  background: var(--pl-primary-soft);

  color: var(--pl-primary);

  flex-shrink: 0;

}



.preview-url {

  flex: 1;

  overflow: hidden;

  text-overflow: ellipsis;

  white-space: nowrap;

}



.preview-pwd {

  font-size: var(--pl-font-xs);

  color: var(--pl-text-secondary);

  flex-shrink: 0;

}



.preview-tag {

  display: inline-block;

  padding: 1px 6px;

  border-radius: 3px;

  font-size: var(--pl-font-xs);

  font-weight: 600;

  flex-shrink: 0;

}



.preview-tag.dup {

  background: var(--pl-warning-soft);

  color: var(--pl-warning);

}



.preview-tag.invalid {

  background: var(--pl-danger-border);

  color: var(--pl-danger);

}



.preview-more {

  font-size: 12px;

  color: var(--pl-text-muted);

  text-align: center;

}



/* ── Directory picker ── */

.dir-empty {

  flex: 1;

  display: flex;

  flex-direction: column;

  align-items: center;

  justify-content: center;

  gap: 8px;

  color: var(--pl-border);

}

.dir-empty p {

  font-size: 13px;

  color: var(--pl-text-muted);

}



.folder-nav {

  display: flex;

  align-items: center;

  justify-content: space-between;

  gap: 8px;

  padding: 8px 12px;

  background: var(--pl-surface-subtle);

  border-radius: 8px;

  border: 1px solid var(--pl-border);

}



.folder-breadcrumb {

  display: flex;

  align-items: center;

  gap: 2px;

  min-width: 0;

  flex: 1;

  overflow: hidden;

}



.crumb {

  font-size: 13px;

  color: var(--pl-text-secondary);

  cursor: pointer;

  padding: 2px 6px;

  border-radius: 4px;

  white-space: nowrap;

}

.crumb:hover { background: var(--pl-border); color: var(--pl-primary); }

.crumb.active { color: var(--pl-text); font-weight: 600; cursor: default; }

.crumb.active:hover { background: transparent; }

.crumb-sep { color: var(--pl-border); flex-shrink: 0; }



.nav-btn {

  width: 28px;

  height: 28px;

  display: flex;

  align-items: center;

  justify-content: center;

  border: none;

  background: var(--pl-border);

  border-radius: 6px;

  color: var(--pl-text-secondary);

  cursor: pointer;

  flex-shrink: 0;

}

.nav-btn:hover:not(:disabled) { background: var(--pl-border); color: var(--pl-text); }

.nav-btn:disabled { opacity: 0.4; cursor: not-allowed; }



.folder-list {

  flex: 1;

  min-height: 0;

  overflow-y: auto;

  border: 1px solid var(--pl-border);

  border-radius: 8px;

}



.folder-empty {

  display: flex;

  flex-direction: column;

  align-items: center;

  gap: 6px;

  padding: 40px 0;

  color: var(--pl-border);

}

.folder-empty span { font-size: 13px; color: var(--pl-text-muted); }



.folder-item {

  display: flex;

  align-items: center;

  gap: 10px;

  padding: 10px 14px;

  cursor: pointer;

  color: var(--pl-text);

  border-bottom: 1px solid var(--pl-hover);

  transition: background 0.1s;

}

.folder-item:last-child { border-bottom: none; }

.folder-item:hover { background: var(--pl-surface-subtle); }



.folder-name { flex: 1; font-size: 13px; }

.folder-arrow { color: var(--pl-border); flex-shrink: 0; }



.target-info {

  font-size: 13px;

  color: var(--pl-text-secondary);

  padding: 4px 0;

}



/* ── Options bar ── */
.options-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 20px;
  background: var(--pl-surface);
  border-radius: 12px;
  border: 1px solid var(--pl-border);
}
.options-bar .el-checkbox {
  margin-right: 0;
}

/* ── Submit bar ── */

.submit-bar {

  display: flex;

  align-items: center;

  justify-content: space-between;

  padding: 12px 20px;

  background: var(--pl-surface);

  border-radius: 12px;

  border: 1px solid var(--pl-border);

}



.submit-info {

  font-size: 13px;

  color: var(--pl-text-secondary);

}

/* Shared light workflow surfaces */
.batch-transfer { gap: var(--pl-space-4); }
.page-header, .panel, .options-bar, .submit-bar { border-color: var(--pl-border); border-radius: var(--pl-radius-card); box-shadow: var(--pl-shadow-card); }
.page-header { padding: var(--pl-space-5) var(--pl-space-6); }
.header-icon { background: var(--pl-primary-soft); color: var(--pl-primary); border-radius: var(--pl-radius-control); }
.header-info h2, .panel-title, .folder-name, .preview-item { color: var(--pl-text); }
.header-info p, .submit-info, .target-info { color: var(--pl-text-secondary); }
.transfer-body { gap: var(--pl-space-4); }
.panel { padding: var(--pl-space-5); gap: var(--pl-space-3); }
.textarea-wrap :deep(.el-textarea__inner) { border-color: var(--pl-border); background: var(--pl-surface-subtle); color: var(--pl-text); }
.preview-list { background: var(--pl-surface-subtle); border: 1px solid var(--pl-border); border-radius: var(--pl-radius-control); }
.preview-item { border: 1px solid var(--pl-border); }
.preview-item.invalid { background: var(--pl-danger-soft); color: var(--pl-danger); }
.preview-item.dup { background: var(--pl-warning-soft); color: var(--pl-warning); }
.preview-platform { background: var(--pl-primary-soft); color: var(--pl-primary); }
.stat-valid { color: var(--pl-success); }
.stat-dup { color: var(--pl-warning); }
.stat-invalid { color: var(--pl-danger); }
.folder-nav { background: var(--pl-surface-subtle); border-color: var(--pl-border); border-radius: var(--pl-radius-control); }
.crumb { color: var(--pl-text-secondary); }
.crumb:hover { background: var(--pl-primary-soft); color: var(--pl-primary); }
.crumb.active { color: var(--pl-text); }
.nav-btn { background: var(--pl-primary-soft); color: var(--pl-primary); border-radius: var(--pl-radius-sm); }
.nav-btn:hover:not(:disabled) { background: var(--pl-primary-border); color: var(--pl-primary-hover); }
.folder-list { border-color: var(--pl-border); border-radius: var(--pl-radius-control); }
.folder-item { border-bottom-color: var(--pl-surface-subtle); color: var(--pl-text); }
.folder-item:hover { background: var(--pl-surface-subtle); }
.options-bar { padding: var(--pl-space-3) var(--pl-space-5); }
.submit-bar { padding: var(--pl-space-3) var(--pl-space-5); }
@media (max-width: 900px) { .transfer-body { flex-direction: column; overflow-y: auto; } .panel { min-height: 360px; } }
@media (max-width: 560px) {
  .page-header, .panel { padding: var(--pl-space-4); }
  .account-bar { flex-wrap: wrap; }
  .options-bar { flex-wrap: wrap; gap: var(--pl-space-2); }
  .submit-bar { align-items: stretch; flex-direction: column; gap: var(--pl-space-3); }
  .submit-bar .el-button { width: 100%; }
}

/* Workflow hierarchy and interaction */
.workflow-steps {
  display: grid;
  grid-template-columns: max-content minmax(32px, 1fr) max-content minmax(32px, 1fr) max-content;
  align-items: center;
  gap: var(--pl-space-3);
  padding: var(--pl-space-3) var(--pl-space-5);
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-card);
  box-shadow: var(--pl-shadow-card);
}

.workflow-step { display: flex; align-items: center; gap: var(--pl-space-2); min-width: 0; color: var(--pl-text-muted); transition: color 180ms ease, transform 180ms ease; }
.workflow-step.active { color: var(--pl-primary); transform: translateY(-1px); }
.workflow-step.complete { color: var(--pl-success); }
.step-index { width: 28px; height: 28px; display: grid; place-items: center; flex: 0 0 auto; border: 1px solid var(--pl-border-strong); border-radius: 50%; background: var(--pl-surface-subtle); font-size: 12px; font-weight: 700; transition: all 180ms ease; }
.workflow-step.active .step-index { color: var(--pl-primary); background: var(--pl-primary-soft); border-color: var(--pl-primary); box-shadow: 0 0 0 4px var(--pl-primary-soft); }
.workflow-step.complete .step-index { color: var(--pl-success); background: var(--pl-success-soft); border-color: var(--pl-success); }
.step-copy { display: flex; flex-direction: column; line-height: 1.25; }
.step-copy strong { color: var(--pl-text); font-size: 12px; font-weight: 650; white-space: nowrap; }
.step-copy small { margin-top: 2px; font-size: var(--pl-font-xs); color: currentColor; white-space: nowrap; }
.step-line { height: 1px; min-width: 24px; background: var(--pl-border); transition: background 180ms ease; }
.step-line.complete { background: var(--pl-success); }

.panel { overflow: hidden; transition: border-color 180ms ease, box-shadow 180ms ease; }
.panel:hover { border-color: var(--pl-border-strong); box-shadow: var(--pl-shadow-float); }
.panel-heading { display: flex; align-items: center; gap: var(--pl-space-3); min-height: 36px; }
.panel-heading > div:nth-child(2) { min-width: 0; }
.panel-step { width: 34px; height: 34px; display: grid; place-items: center; flex: 0 0 auto; border-radius: var(--pl-radius-sm); color: var(--pl-primary); background: var(--pl-primary-soft); font-size: var(--pl-font-xs); font-weight: 750; letter-spacing: .04em; }
.panel-title { font-size: 14px; font-weight: 700; }
.panel-hint { margin-top: 2px; color: var(--pl-text-muted); font-size: var(--pl-font-xs); line-height: 1.35; }
.selection-count { margin-left: auto; padding: 4px 9px; border-radius: 999px; background: var(--pl-success-soft); color: var(--pl-success); font-size: var(--pl-font-xs); font-weight: 650; white-space: nowrap; }

.account-bar { padding: var(--pl-space-2); border-radius: var(--pl-radius-control); background: var(--pl-surface-subtle); border: 1px solid var(--pl-border); }
.textarea-wrap :deep(.el-textarea__inner) { padding: 14px; line-height: 1.7; transition: background 150ms ease, box-shadow 150ms ease; }
.textarea-wrap :deep(.el-textarea__inner:focus) { background: var(--pl-surface); }
.link-stats { flex-wrap: wrap; gap: var(--pl-space-2); }
.link-stats > span { padding: 4px 8px; border-radius: 999px; background: var(--pl-surface-subtle); border: 1px solid var(--pl-border); }
.preview-item { min-height: 34px; transition: transform 150ms ease, box-shadow 150ms ease; }
.preview-item:hover { transform: translateX(2px); box-shadow: var(--pl-shadow-card); }

.dir-empty { text-align: center; }
.dir-empty strong { color: var(--pl-text-secondary); font-size: 13px; }
.empty-icon { width: 52px; height: 52px; display: grid; place-items: center; border-radius: 16px; color: var(--pl-primary); background: var(--pl-primary-soft); }
.folder-item { min-height: 46px; transition: background 150ms ease, padding 150ms ease, color 150ms ease; }
.folder-item:hover { padding-left: 18px; color: var(--pl-primary-hover); background: var(--pl-primary-soft); }
.folder-item:hover .folder-arrow { color: var(--pl-primary); transform: translateX(2px); }
.folder-arrow { transition: color 150ms ease, transform 150ms ease; }
.target-info { display: flex; align-items: center; gap: var(--pl-space-2); padding: var(--pl-space-2) var(--pl-space-3); border-radius: var(--pl-radius-control); background: var(--pl-success-soft); }
.target-info strong { color: var(--pl-success); }
.target-ready { margin-left: auto; padding: 2px 7px; border-radius: 999px; color: var(--pl-success); background: var(--pl-surface); font-size: var(--pl-font-xs); font-weight: 650; }

.options-bar { gap: var(--pl-space-3); }
.options-heading { display: flex; align-items: center; gap: var(--pl-space-3); margin-right: var(--pl-space-1); min-width: 170px; }
.options-heading > div { display: flex; flex-direction: column; }
.options-heading strong { color: var(--pl-text); font-size: 13px; }
.options-heading small { color: var(--pl-text-muted); font-size: var(--pl-font-xs); }
.option-card { display: flex; align-items: center; gap: var(--pl-space-2); flex: 1; min-width: 180px; padding: 8px 10px; border: 1px solid var(--pl-border); border-radius: var(--pl-radius-control); background: var(--pl-surface-subtle); cursor: pointer; transition: border-color 150ms ease, background 150ms ease, transform 150ms ease; }
.option-card:hover { border-color: var(--pl-primary); transform: translateY(-1px); }
.option-card.selected { border-color: var(--pl-primary); background: var(--pl-primary-soft); }
.option-card > span { display: flex; flex-direction: column; min-width: 0; }
.option-card strong { color: var(--pl-text); font-size: var(--pl-font-xs); font-weight: 650; }
.option-card small { color: var(--pl-text-muted); font-size: var(--pl-font-xs); white-space: nowrap; }
.verify-button { margin-left: auto; flex: 0 0 auto; }

.submit-bar { min-height: 64px; border-color: var(--pl-border-strong); box-shadow: var(--pl-shadow-float); }
.submit-info { display: flex; align-items: center; gap: var(--pl-space-2); min-width: 0; }
.submit-info strong { color: var(--pl-primary); }
.submit-state-dot { width: 8px; height: 8px; flex: 0 0 auto; border-radius: 50%; background: var(--pl-warning); box-shadow: 0 0 0 4px var(--pl-warning-soft); }
.submit-bar :deep(.el-button) { min-width: 132px; box-shadow: 0 6px 16px rgba(52, 120, 246, .18); transition: transform 150ms ease, box-shadow 150ms ease; }
.submit-bar :deep(.el-button:not(.is-disabled):hover) { transform: translateY(-1px); box-shadow: 0 8px 20px rgba(52, 120, 246, .24); }
.submit-bar :deep(.el-button.is-disabled) { box-shadow: none; }

@media (max-width: 1120px) {
  .options-bar { flex-wrap: wrap; }
  .options-heading { width: 100%; }
  .verify-button { margin-left: 0; }
}

@media (max-width: 760px) {
  .workflow-steps { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--pl-space-2); }
  .step-line { display: none; }
  .step-copy small { display: none; }
  .workflow-step { justify-content: center; }
}

@media (max-width: 560px) {
  .workflow-steps { padding: var(--pl-space-3); }
  .step-copy strong { font-size: var(--pl-font-xs); }
  .panel-heading { align-items: flex-start; }
  .panel-hint { display: none; }
  .selection-count { align-self: center; }
  .option-card { min-width: 100%; }
  .verify-button { width: 100%; }
}
</style>

