<template>
  <div class="qr-panel">
    <div class="code-area">
      <img v-if="qrCode" :src="qrCode" :alt="app + '登录二维码'" width="224" height="224" />
      <template v-else-if="loading">
        <Loader2 class="spin" :size="30" />
        <span>正在获取二维码…</span>
      </template>
      <template v-else>
        <QrCode :size="46" :stroke-width="1.5" />
        <el-button type="primary" @click="start">{{ error ? '刷新二维码' : '开始登录' }}</el-button>
      </template>
    </div>
    <div class="instructions">
      <h3>使用{{ app }}扫码登录</h3>
      <p>用手机扫描二维码，核对账号和授权信息后确认。验证通过后，PanLite 会自动添加账号并在本机加密保存凭证。</p>
      <p v-if="platform === 'baidu'">请用百度网盘 App 首页右上角的相机扫码。若手机提示授权给其他应用，请取消。</p>
      <div aria-live="polite">
        <p v-if="error" class="error">{{ error }}</p>
        <p v-else-if="qrCode" class="waiting">等待手机确认 · {{ remaining }} 秒后失效</p>
      </div>
      <el-button v-if="qrCode" link type="primary" @click="start">刷新二维码</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Loader2, QrCode } from 'lucide-vue-next'
import { qrApps, type QrPlatform } from '@shared/qr-login'
import { electronApi } from '../api/ipc'

const props = defineProps<{ platform: QrPlatform }>()
const emit = defineEmits<{ saved: [nickname: string] }>()
const app = computed(() => qrApps[props.platform])
const qrCode = ref('')
const error = ref('')
const remaining = ref(0)
const loading = ref(false)
let version = 0
let sessionId = ''
let timer: ReturnType<typeof setTimeout> | undefined
let countdown: ReturnType<typeof setInterval> | undefined

function clear() {
  version++
  clearTimeout(timer)
  clearInterval(countdown)
  if (sessionId) void electronApi.cancelQrLogin(sessionId).catch(() => {})
  sessionId = ''
  qrCode.value = ''
  loading.value = false
}

async function start() {
  clear()
  const current = version
  error.value = ''
  loading.value = true
  try {
    const result = await electronApi.startQrLogin(props.platform)
    if (current !== version) {
      if (result.status === 'ready') await electronApi.cancelQrLogin(result.sessionId)
      return
    }
    loading.value = false
    if (result.status !== 'ready') {
      error.value = result.error
      return
    }
    sessionId = result.sessionId
    qrCode.value = result.qrCode
    remaining.value = result.expiresIn
    const deadline = Date.now() + result.expiresIn * 1000
    countdown = setInterval(() => {
      remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      if (!remaining.value) {
        clear()
        error.value = '二维码已过期，请刷新'
      }
    }, 1000)
    schedulePoll(current, result.interval)
  } catch {
    if (current !== version) return
    clear()
    error.value = '无法获取二维码，请重试'
  }
}

function schedulePoll(current: number, interval: number) {
  timer = setTimeout(async () => {
    if (current !== version) return
    try {
      const result = await electronApi.pollQrLogin(sessionId)
      if (current !== version) return
      if (result.status === 'pending') return schedulePoll(current, result.interval)
      sessionId = ''
      clear()
      if (result.status === 'saved') emit('saved', result.nickname)
      else error.value = result.error
    } catch {
      if (current !== version) return
      clear()
      error.value = '登录状态查询失败，请刷新二维码'
    }
  }, interval * 1000)
}

onBeforeUnmount(clear)
</script>

<style scoped>
.qr-panel { display: grid; grid-template-columns: 236px 1fr; gap: 28px; align-items: center; padding: 12px 8px 20px; }
.code-area { aspect-ratio: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; color: var(--pl-primary); border: 1px solid var(--pl-border); border-radius: 12px; background: var(--pl-surface-subtle); }
.code-area img { width: 96%; height: auto; border-radius: 8px; image-rendering: pixelated; }
.instructions h3 { color: var(--pl-text); font-size: 16px; margin: 0 0 10px; }
.instructions p { color: var(--pl-text-secondary); line-height: 1.7; font-size: 13px; margin: 0 0 12px; }
.instructions .waiting { color: var(--pl-primary); }
.instructions .error { color: var(--pl-danger); overflow-wrap: anywhere; }
.spin { animation: rotate 1s linear infinite; }
@keyframes rotate { to { transform: rotate(360deg); } }
@media (max-width: 570px) {
  .qr-panel { grid-template-columns: 1fr; gap: 16px; }
  .code-area { width: min(100%, 236px); justify-self: center; }
}
</style>
