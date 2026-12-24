<template>
  <el-dialog
    :model-value="modelValue"
    width="min(680px, 94vw)"
    top="6vh"
    :show-close="true"
    @close="onClose"
    class="add-account-dialog"
    :close-on-click-modal="false"
  >
    <template #header>
      <div class="dialog-header">
        <h2>添加网盘账号</h2>
        <p>选择网盘后，使用推荐方式登录或填写已有授权。</p>
      </div>
    </template>

    <!-- Step 1: Select platform -->
    <div class="form-section">
      <label class="form-label">网盘类型</label>
      <el-select v-model="selectedPlatform" style="width: 100%" @change="onPlatformChange">
        <el-option label="夸克网盘" value="quark" />
        <el-option label="百度网盘" value="baidu" />
        <el-option label="UC网盘" value="uc" />
        <el-option label="迅雷网盘" value="xunlei" />
        <el-option label="WebDAV" value="webdav" />
        <el-option label="阿里云盘" value="aliyun" />
        <el-option label="123云盘" value="pan123" />
        <el-option label="阿里云盘·网页版" value="aliyun_web" />
      </el-select>
    </div>

    <!-- Step 2: Login method selector -->
    <div class="method-selector">
      <button
        v-for="m in currentMethods"
        :key="m.key"
        class="method-btn"
        :class="{ active: activeMethod === m.key }"
        type="button"
        :aria-pressed="activeMethod === m.key"
        @click="activeMethod = m.key"
      >
        <component :is="m.icon" :size="16" />
        <span>{{ m.label }}</span>
      </button>
    </div>

    <QrAccountLogin v-if="modelValue && qrPlatform" :key="qrPlatform" :platform="qrPlatform"
      @saved="onQrSaved" />

    <div v-if="!qrPlatform && authSupportHint" class="auth-support-hint">
      <ShieldCheck :size="14" />
      <span>{{ authSupportHint }}</span>
    </div>

    <!-- Quark: Auto Cookie Login -->
    <div v-if="selectedPlatform === 'webdav'" class="method-body">
      <div class="form-card">
        <div class="help-steps">
          <div class="help-title">支持 Nextcloud、Alist、群晖/威联通 NAS 及各类 WebDAV 网盘桥</div>
          <div class="help-step"><span class="help-num">1</span>填写服务器地址（如 <strong>https://dav.example.com/dav</strong>）</div>
          <div class="help-step"><span class="help-num">2</span>填写账号密码；Alist 用户填列表里显示的账号密码</div>
        </div>
        <el-form label-position="top">
          <el-form-item label="服务器地址" required>
            <el-input v-model="webdavServerUrl" placeholder="https://dav.example.com/dav" />
          </el-form-item>
          <el-form-item label="账号">
            <el-input v-model="webdavUsername" placeholder="WebDAV 用户名" autocomplete="off" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="webdavPassword" type="password" show-password autocomplete="new-password" placeholder="WebDAV 密码或应用密码" />
          </el-form-item>
          <el-form-item label="账号昵称">
            <el-input v-model="webdavNickname" placeholder="例如：我的 NAS（可选）" />
          </el-form-item>
        </el-form>
      </div>
    </div>

    <div v-if="selectedPlatform === 'aliyun'" class="method-body">

      <div class="form-card">

        <div class="help-steps">

          <div class="help-title">使用自有开放平台应用授权</div>

          <div class="help-step"><span class="help-num">1</span>先在设置中填写你的开放平台应用 Client ID 和 Client Secret</div>

          <div class="help-step"><span class="help-num">2</span>通过该应用的授权流程获得授权码，或准备同一应用签发的 Refresh Token</div>

          <div class="help-step"><span class="help-num">3</span>在下方任选一种凭据填写后保存。公共工具签发的令牌不能用自己的应用配置续期</div>

        </div>

        <el-button style="margin-bottom: 10px" @click="openAliyunSettings">前往设置配置应用</el-button>

        <el-form label-position="top">

          <el-form-item label="账号昵称">

            <el-input v-model="aliyunNickname" placeholder="例如：阿里云盘（可选）" />

          </el-form-item>

          <el-form-item label="同一应用的 Refresh Token（与授权码二选一）">

            <el-input v-model="aliyunRefreshToken" type="textarea" :rows="3" placeholder="必须由设置中配置的同一应用签发" />

          </el-form-item>

        </el-form>

        <div class="help-steps" style="margin-top: 8px">

          <div class="help-title">使用授权码换取令牌</div>

          <div class="help-step"><span class="help-num">·</span>没有 Refresh Token 时，粘贴该应用授权流程返回的授权码</div>

        </div>

        <el-form label-position="top">

          <el-form-item label="自有应用授权码">

            <el-input v-model="aliyunCode" placeholder="粘贴自有应用的授权码" />

          </el-form-item>

        </el-form>

        <el-alert v-if="aliyunError" :title="aliyunError" type="error" :closable="false" />

      </div>

    </div>

    <div v-if="selectedPlatform === 'pan123'" class="method-body">
      <div class="form-card">
        <el-form label-position="top">
          <el-form-item label="账号昵称">
            <el-input v-model="pan123Nickname" placeholder="例如：123云盘（可选）" />
          </el-form-item>
          <el-form-item label="Client ID" required>
            <el-input v-model="pan123ClientId" placeholder="123开放平台 Client ID" autocomplete="off" />
          </el-form-item>
          <el-form-item label="Client Secret" required>
            <el-input v-model="pan123ClientSecret" type="password" show-password placeholder="123开放平台 Client Secret" autocomplete="new-password" />
          </el-form-item>
        </el-form>
        <el-alert v-if="pan123Error" :title="pan123Error" type="error" :closable="false" />
      </div>
    </div>

    <div v-if="selectedPlatform === 'aliyun_web'" class="method-body">

      <div class="form-card">

        <div class="help-steps">

          <div class="help-title">网页版通道支持批量分享/转存（开放平台版不支持）</div>

          <div class="help-step"><span class="help-num">1</span>用浏览器登录 <strong>www.alipan.com</strong>（阿里云盘网页版）</div>

          <div class="help-step"><span class="help-num">2</span>按 <kbd>F12</kbd> → <strong>Application</strong> → <strong>Local Storage</strong> → <strong>https://www.alipan.com</strong></div>

          <div class="help-step"><span class="help-num">3</span>找到 <strong>token</strong> 项，复制其中 <strong>refreshToken</strong> 字段的值粘贴到下面</div>

          <div class="help-step"><span class="help-num">4</span>该通道为社区逆向接口，存在随官方调整失效的可能</div>

        </div>

        <el-form label-position="top">

          <el-form-item label="账号昵称">

            <el-input v-model="aliyunWebNickname" placeholder="例如：阿里云盘·网页版（可选）" />

          </el-form-item>

          <el-form-item label="Refresh Token" required>

            <el-input v-model="aliyunWebRefreshToken" type="textarea" :rows="3" placeholder="粘贴网页版 refreshToken（较长的一段字符）" />

          </el-form-item>

        </el-form>

      </div>

    </div>

    <div v-if="selectedPlatform === 'quark' && activeMethod === 'auto'" class="method-body">
      <InlineAccountLogin :key="'quark-' + contextVersion" platform="quark" @result="onInlineResult('quark', $event)" @fallback="startQuarkAuto" />
      <p v-if="quarkAuto.step === 'logging'" class="action-hint">请在官方登录窗口中完成登录。</p>
      <p v-if="quarkAuto.step === 'success'" class="action-hint">{{ quarkAuto.result.nickname || '夸克用户' }} 登录成功，请添加账号。</p>
      <p v-if="quarkAuto.step === 'failed'" class="oauth-error">{{ quarkAuto.error }}</p>
    </div>

    <!-- Quark: Manual Cookie -->
    <div v-if="selectedPlatform === 'quark' && activeMethod === 'manual'" class="method-body">
      <div class="form-card">
        <div class="help-steps">
          <div class="help-title">获取 Cookie 步骤：</div>
          <div class="help-step"><span class="help-num">1</span>用浏览器打开 <strong>pan.quark.cn</strong> 并登录</div>
          <div class="help-step"><span class="help-num">2</span>按 <kbd>F12</kbd> 打开开发者工具</div>
          <div class="help-step"><span class="help-num">3</span>点击顶部 <strong>Application</strong>（应用程序）标签</div>
          <div class="help-step"><span class="help-num">4</span>左侧展开 <strong>Cookies</strong> → 点击 <strong>https://pan.quark.cn</strong></div>
          <div class="help-step"><span class="help-num">5</span>右键表格 → <strong>Select All</strong> → 右键 → <strong>Copy</strong></div>
          <div class="help-step"><span class="help-num">6</span>粘贴到下方输入框</div>
        </div>
        <el-form label-position="top">
          <el-form-item label="账号昵称">
            <el-input v-model="manualNickname" placeholder="给账号起个名字（可选）" />
          </el-form-item>
          <el-form-item label="Cookie">
            <el-input
              v-model="manualCookie"
              type="textarea"
              :rows="5"
              placeholder="粘贴夸克网盘 Cookie"
            />
          </el-form-item>
        </el-form>
        <el-alert type="warning" :closable="false" show-icon>
          请勿粘贴他人账号信息，仅使用自己的账号凭证
        </el-alert>
      </div>
    </div>

    <!-- Baidu: Auto Cookie Login -->
    <div v-if="selectedPlatform === 'baidu' && activeMethod === 'auto'" class="method-body">
      <div class="split-layout">
        <div class="steps-panel">
          <div class="step-item" v-for="(step, i) in baiduCookieSteps" :key="i">
            <div class="step-num" :class="{ done: baiduAuto.step === 'success' && i < 4 }">
              <Check v-if="baiduAuto.step === 'success' && i < 4" :size="14" />
              <span v-else>{{ i + 1 }}</span>
            </div>
            <div class="step-content">
              <div class="step-title">{{ step.title }}</div>
              <div class="step-desc">{{ step.desc }}</div>
            </div>
          </div>
        </div>
        <div class="action-panel">
          <div class="status-tag" :class="baiduAuto.step">
            <component :is="stepStatusIcon(baiduAuto.step)" :size="14" />
            {{ stepStatusText(baiduAuto.step, '登录') }}
          </div>
          <div v-if="baiduAuto.step === 'idle'" class="action-center">
            <el-button type="primary" size="large" @click="startBaiduAuto">
              <Monitor :size="16" style="margin-right: 6px" />
              开始登录
            </el-button>
            <p class="action-hint">将打开百度网盘登录页面</p>
          </div>
          <div v-else-if="baiduAuto.step === 'logging'" class="action-center">
            <div class="pulse-ring"><Monitor :size="28" /></div>
            <p class="action-hint">请在弹出的窗口中登录百度账号</p>
          </div>
          <div v-else-if="baiduAuto.step === 'success'" class="action-center success">
            <CheckCircle2 :size="32" />
            <p class="nickname">{{ baiduAuto.result.nickname }}</p>
          </div>
          <div v-else-if="baiduAuto.step === 'failed'" class="action-center failed">
            <XCircle :size="32" />
            <p>{{ baiduAuto.error }}</p>
            <el-button size="small" @click="resetBaiduAuto">重试</el-button>
          </div>
        </div>
      </div>
      <div class="security-notice">
        <ShieldCheck :size="14" />
        <span>登录态仅保存在本地 · Cookie 加密存储 · 不读取系统浏览器数据</span>
      </div>
    </div>

    <!-- Baidu: OAuth -->
    <div v-if="selectedPlatform === 'baidu' && activeMethod === 'oauth'" class="method-body">
      <div class="split-layout">
        <div class="steps-panel">
          <div class="step-item" v-for="(step, i) in baiduOAuthSteps" :key="i">
            <div class="step-num" :class="{ done: baiduOAuthStep === 'success' && i < 3 }">
              <Check v-if="baiduOAuthStep === 'success' && i < 3" :size="14" />
              <span v-else>{{ i + 1 }}</span>
            </div>
            <div class="step-content">
              <div class="step-title">{{ step.title }}</div>
              <div class="step-desc">{{ step.desc }}</div>
            </div>
          </div>
        </div>
        <div class="action-panel">
          <div v-if="baiduOAuthStep === 'code'">
            <el-form label-position="top">
              <el-form-item label="账号昵称">
                <el-input v-model="baiduOAuthNickname" placeholder="给账号起个名字（可选）" />
              </el-form-item>
              <el-form-item>
                <el-button type="primary" @click="openBaiduAuth" :loading="baiduOAuthOpening">
                  <ExternalLink :size="14" style="margin-right: 4px" />
                  打开授权页面
                </el-button>
                <el-button v-if="baiduOAuthUrl" @click="copyBaiduAuthUrl">复制授权地址</el-button>
              </el-form-item>
              <div v-if="baiduOAuthError" class="oauth-error">
                <span>{{ baiduOAuthError }}</span>
                <el-button v-if="baiduOAuthNeedsConfig" link type="primary" @click="openBaiduSettings">前往设置</el-button>
              </div>
              <el-form-item label="授权码">
                <el-input v-model="baiduOAuthCode" placeholder="粘贴百度授权后的授权码" />
              </el-form-item>
            </el-form>
          </div>
          <div v-else-if="baiduOAuthStep === 'exchanging'" class="action-center">
            <div class="pulse-ring"><Key :size="28" /></div>
            <p class="action-hint">正在换取 Token...</p>
          </div>
          <div v-else-if="baiduOAuthStep === 'success'" class="action-center success">
            <CheckCircle2 :size="32" />
            <p class="nickname">{{ baiduOAuthResult.nickname }}</p>
          </div>
          <div v-else-if="baiduOAuthStep === 'failed'" class="action-center failed">
            <XCircle :size="32" />
            <p>{{ baiduOAuthError }}</p>
            <el-button size="small" @click="resetBaiduOAuth">重试</el-button>
          </div>
        </div>
      </div>
    </div>

    <!-- Baidu: Manual Cookie -->
    <div v-if="selectedPlatform === 'baidu' && activeMethod === 'manual'" class="method-body">
      <div class="form-card">
        <div class="help-steps">
          <div class="help-title">获取 Cookie 步骤：</div>
          <div class="help-step"><span class="help-num">1</span>用浏览器打开 <strong>pan.baidu.com</strong> 并登录</div>
          <div class="help-step"><span class="help-num">2</span>按 <kbd>F12</kbd> 打开开发者工具</div>
          <div class="help-step"><span class="help-num">3</span>点击顶部 <strong>Application</strong>（应用程序）标签</div>
          <div class="help-step"><span class="help-num">4</span>左侧展开 <strong>Cookies</strong> → 点击 <strong>https://pan.baidu.com</strong></div>
          <div class="help-step"><span class="help-num">5</span>在右侧表格中找到 <strong>BDUSS</strong>，双击 Value 列复制值</div>
          <div class="help-step"><span class="help-num">6</span>格式：<code>BDUSS=你的值; BDUSS_BFESS=你的值</code>，粘贴到下方</div>
        </div>
        <el-form label-position="top">
          <el-form-item label="账号昵称">
            <el-input v-model="manualNickname" placeholder="给账号起个名字（可选）" />
          </el-form-item>
          <el-form-item label="Cookie">
            <el-input
              v-model="manualCookie"
              type="textarea"
              :rows="5"
              placeholder="粘贴百度网盘 Cookie（至少包含 BDUSS）"
            />
          </el-form-item>
        </el-form>
        <el-alert type="warning" :closable="false" show-icon>
          请勿粘贴他人账号信息，仅使用自己的账号凭证
        </el-alert>
      </div>
    </div>

    <!-- UC: Auto Cookie Login -->
    <div v-if="selectedPlatform === 'uc' && activeMethod === 'auto'" class="method-body">
      <InlineAccountLogin :key="'uc-' + contextVersion" platform="uc" @result="onInlineResult('uc', $event)" @fallback="startUcAuto" />
      <p v-if="ucAuto.step === 'logging'" class="action-hint">请在官方登录窗口中完成登录。</p>
      <p v-if="ucAuto.step === 'success'" class="action-hint">{{ ucAuto.result.nickname || 'UC用户' }} 登录成功，请添加账号。</p>
      <p v-if="ucAuto.step === 'failed'" class="oauth-error">{{ ucAuto.error }}</p>
    </div>

    <!-- UC: Manual Cookie -->
    <div v-if="selectedPlatform === 'uc' && activeMethod === 'manual'" class="method-body">
      <div class="form-card">
        <div class="help-steps">
          <div class="help-title">获取 Cookie 步骤：</div>
          <div class="help-step"><span class="help-num">1</span>用浏览器打开 <strong>drive.uc.cn</strong> 并登录</div>
          <div class="help-step"><span class="help-num">2</span>按 <kbd>F12</kbd> 打开开发者工具</div>
          <div class="help-step"><span class="help-num">3</span>点击顶部 <strong>Application</strong>（应用程序）标签</div>
          <div class="help-step"><span class="help-num">4</span>左侧展开 <strong>Cookies</strong> → 点击 <strong>https://drive.uc.cn</strong></div>
          <div class="help-step"><span class="help-num">5</span>右键表格 → <strong>Select All</strong> → 右键 → <strong>Copy</strong></div>
          <div class="help-step"><span class="help-num">6</span>粘贴到下方输入框</div>
        </div>
        <el-form label-position="top">
          <el-form-item label="账号昵称">
            <el-input v-model="manualNickname" placeholder="给账号起个名字（可选）" />
          </el-form-item>
          <el-form-item label="Cookie">
            <el-input v-model="manualCookie" type="textarea" :rows="5" placeholder="粘贴 UC 网盘 Cookie" />
          </el-form-item>
        </el-form>
      </div>
    </div>

    <!-- Xunlei: Browser Login -->
    <div v-if="selectedPlatform === 'xunlei' && activeMethod === 'auto'" class="method-body">
      <div class="split-layout">
        <div class="steps-panel">
          <div class="step-item" v-for="(step, i) in xunleiSteps" :key="i">
            <div class="step-num" :class="{ done: xunleiAuto.step === 'success' && i < 4 }">
              <Check v-if="xunleiAuto.step === 'success' && i < 4" :size="14" />
              <span v-else>{{ i + 1 }}</span>
            </div>
            <div class="step-content">
              <div class="step-title">{{ step.title }}</div>
              <div class="step-desc">{{ step.desc }}</div>
            </div>
          </div>
        </div>
        <div class="action-panel">
          <div class="status-tag" :class="xunleiAuto.step">
            <component :is="stepStatusIcon(xunleiAuto.step)" :size="14" />
            {{ stepStatusText(xunleiAuto.step, '登录') }}
          </div>
          <div v-if="xunleiAuto.step === 'idle'" class="action-center">
            <el-button type="primary" size="large" @click="startXunleiAuto">
              <Monitor :size="16" style="margin-right: 6px" />
              开始登录
            </el-button>
            <p class="action-hint">将打开迅雷官方授权登录页面，登录后自动获取访问 Token</p>
          </div>
          <div v-else-if="xunleiAuto.step === 'logging'" class="action-center">
            <div class="pulse-ring"><Monitor :size="28" /></div>
            <p class="action-hint">请在弹出的窗口中登录迅雷账号</p>
          </div>
          <div v-else-if="xunleiAuto.step === 'success'" class="action-center success">
            <CheckCircle2 :size="32" />
            <p class="nickname">{{ xunleiAuto.result.nickname }}</p>
          </div>
          <div v-else-if="xunleiAuto.step === 'failed'" class="action-center failed">
            <XCircle :size="32" />
            <p>{{ xunleiAuto.error }}</p>
            <el-button size="small" @click="resetXunleiAuto">重试</el-button>
          </div>
        </div>
      </div>
      <div class="security-notice">
        <ShieldCheck :size="14" />
        <span>登录态仅保存在本地 · Token 加密存储</span>
      </div>
    </div>

    <!-- Xunlei: Manual Token -->
    <div v-if="selectedPlatform === 'xunlei' && activeMethod === 'token'" class="method-body">
      <div class="form-card">
        <div class="help-steps">
          <div class="help-title">获取 Refresh Token 步骤：</div>
          <div class="help-step"><span class="help-num">1</span>用浏览器打开 <strong>pan.xunlei.com</strong> 并登录</div>
          <div class="help-step"><span class="help-num">2</span>按 <kbd>F12</kbd> 打开开发者工具 → <strong>Application</strong></div>
          <div class="help-step"><span class="help-num">3</span>左侧 <strong>Local Storage</strong> → 点击 <strong>https://pan.xunlei.com</strong></div>
          <div class="help-step"><span class="help-num">4</span>找到 <strong>refresh_token</strong>，复制其值</div>
        </div>
        <el-form label-position="top">
          <el-form-item label="账号昵称">
            <el-input v-model="manualNickname" placeholder="给账号起个名字（可选）" />
          </el-form-item>
          <el-form-item label="Refresh Token">
            <el-input v-model="manualToken" placeholder="粘贴 refresh_token" />
          </el-form-item>
        </el-form>
      </div>
    </div>

    <template #footer>
      <div class="dialog-footer">
        <el-button @click="onClose">取消</el-button>
        <el-button v-if="!qrPlatform" type="primary" @click="onConfirm" :loading="saving">添加账号</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { qrApps, type QrPlatform } from '@shared/qr-login'
import QrAccountLogin from './QrAccountLogin.vue'
import { ref, computed, markRaw, shallowRef, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import {
  QrCode, Globe, PenSquare, KeyRound, Monitor, Check, CheckCircle2,
  XCircle, ShieldCheck, ExternalLink, Key, Loader2,
} from 'lucide-vue-next'
import type { AddAccountParams, Platform } from '@shared/types'
import type { InlineLoginPlatform, InlineLoginResult } from '@shared/inline-login'
import InlineAccountLogin from './InlineAccountLogin.vue'
import { electronApi, type BaiduLoginResult } from '../api/ipc'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; success: [] }>()
const router = useRouter()

const saving = ref(false)
const selectedPlatform = ref<Platform>('quark')
const activeMethod = ref('qr')
const qrPlatform = computed(() => activeMethod.value === 'qr' && Object.prototype.hasOwnProperty.call(qrApps, selectedPlatform.value)
  ? selectedPlatform.value as QrPlatform : null)

function onQrSaved(nickname: string) {
  ElMessage.success('已添加账号 ' + nickname)
  emit('update:modelValue', false)
  emit('success')
  resetForms()
}
const contextVersion = ref(0)
let disposed = false
const requestVersions = new Map<string, number>()

function captureRequest(channel: string): () => boolean {
  const context = contextVersion.value
  const version = (requestVersions.get(channel) || 0) + 1
  requestVersions.set(channel, version)
  return () => !disposed && props.modelValue && context === contextVersion.value && requestVersions.get(channel) === version
}

type Step = 'idle' | 'logging' | 'success' | 'failed'
type WindowLoginState<Result> =
  | { step: 'idle' | 'logging' }
  | { step: 'success'; result: Result }
  | { step: 'failed'; error: string }

function createWindowLogin<Result extends { success: boolean; error?: string }>(
  platform: InlineLoginPlatform | 'baidu' | 'xunlei',
  login: () => Promise<Result>,
) {
  const state = shallowRef<WindowLoginState<Result>>({ step: 'idle' })
  const channel = `${platform}-login`

  function reset() { state.value = { step: 'idle' } }

  async function start() {
    const isCurrent = captureRequest(channel)
    if (!isCurrent()) return
    state.value = { step: 'logging' }
    try {
      const result = await login()
      if (isCurrent()) {
        state.value = result.success
          ? { step: 'success', result }
          : { step: 'failed', error: result.error || '登录失败' }
      }
    } catch (error) {
      if (isCurrent()) state.value = { step: 'failed', error: String(error) }
    }
  }

  function acceptInline(result: Result) {
    captureRequest(channel)
    state.value = result.success ? { step: 'success', result } : { step: 'idle' }
  }

  return { state, start, reset, acceptInline }
}

const autoLogins = {
  quark: createWindowLogin('quark', () => electronApi.openQuarkLogin()),
  baidu: createWindowLogin('baidu', () => electronApi.loginBaiduCookie()),
  uc: createWindowLogin('uc', () => electronApi.loginUc()),
  xunlei: createWindowLogin('xunlei', () => electronApi.openXunleiLogin()),
}
const { state: quarkAuto, start: startQuarkAuto } = autoLogins.quark
const { state: baiduAuto, start: startBaiduAuto, reset: resetBaiduAuto } = autoLogins.baidu
const { state: ucAuto, start: startUcAuto } = autoLogins.uc
const { state: xunleiAuto, start: startXunleiAuto, reset: resetXunleiAuto } = autoLogins.xunlei

function resetLoginChoices() {
  for (const login of Object.values(autoLogins)) login.reset()
  resetBaiduOAuth()
  manualNickname.value = ''
  manualCookie.value = ''
  manualToken.value = ''
}

function invalidateRequests() {
  contextVersion.value++
  saving.value = false
  aliyunExchanging.value = false
  baiduOAuthOpening.value = false
  for (const login of Object.values(autoLogins)) {
    if (login.state.value.step === 'logging') login.reset()
  }
  if (baiduOAuthStep.value === 'exchanging') baiduOAuthStep.value = 'code'
}

// ── Login method definitions ──

const qrMethod = { key: 'qr', label: '扫码登录', icon: markRaw(QrCode) }

const webMethod = { key: 'auto', label: '网页登录', icon: markRaw(Globe) }
const manualMethod = { key: 'manual', label: '手动粘贴 Cookie', icon: markRaw(PenSquare) }
const cookieMethods = [qrMethod, webMethod, manualMethod]
const loginMethods = {
  quark: cookieMethods,
  uc: cookieMethods,
  baidu: [qrMethod, webMethod, { key: 'oauth', label: 'OAuth 授权', icon: markRaw(KeyRound) }, manualMethod],
  xunlei: [qrMethod, webMethod, { key: 'token', label: '粘贴 Refresh Token', icon: markRaw(KeyRound) }],
  webdav: [{ key: 'account', label: '服务器账号', icon: markRaw(KeyRound) }],
  aliyun: [{ key: 'oauth', label: '开放平台授权码', icon: markRaw(Globe) }],
  pan123: [{ key: 'token', label: '开放平台凭据', icon: markRaw(KeyRound) }],
  aliyun_web: [{ key: 'token', label: '网页版 Refresh Token', icon: markRaw(KeyRound) }],
}
const currentMethods = computed(() => loginMethods[selectedPlatform.value])

const authSupportHint = computed(() => {
  if (selectedPlatform.value === 'quark') {
    return '使用夸克官方网页会话，可在当前页扫码登录；二维码和验证方式由官方页面提供。页面无法使用时可选择官方登录窗口。'
  }
  if (selectedPlatform.value === 'uc') {
    return '使用 UC 官方网页登录 Cookie，可在当前页完成登录；验证网盘权限后才允许保存，页面异常时可选择官方登录窗口。'
  }
  if (selectedPlatform.value === 'baidu') {
    return '扫码和网页登录已支持文件管理、下载、预览、分享、转存与云端迁移；也可选用 OAuth 授权。'
  }
  if (selectedPlatform.value === 'xunlei') {
    return '推荐使用扫码登录，也支持通过官方网页登录或已有的 Refresh Token。'
  }
  return ''
})

function onPlatformChange() {
  activeMethod.value = currentMethods.value[0].key
  if (selectedPlatform.value === 'aliyun') { aliyunCode.value = ''; aliyunError.value = ''; aliyunTokens.value = null; aliyunRefreshToken.value = '' }
  if (selectedPlatform.value === 'pan123') { pan123Tokens.value = null; pan123Error.value = ''; pan123ClientId.value = ''; pan123ClientSecret.value = '' }
  if (selectedPlatform.value === 'aliyun_web') { aliyunWebRefreshToken.value = '' }
  resetLoginChoices()
}

// ── Step status helpers ──

function stepStatusIcon(step: Step) {
  switch (step) {
    case 'idle': return markRaw(Monitor)
    case 'logging': return markRaw(Loader2)
    case 'success': return markRaw(CheckCircle2)
    case 'failed': return markRaw(XCircle)
  }
}

function stepStatusText(step: Step, action: string) {
  switch (step) {
    case 'idle': return '准备就绪'
    case 'logging': return `等待${action}...`
    case 'success': return '登录成功'
    case 'failed': return '登录失败'
  }
}

function onInlineResult(platform: InlineLoginPlatform, result: InlineLoginResult) {
  if (!props.modelValue || selectedPlatform.value !== platform || activeMethod.value !== 'auto') return
  autoLogins[platform].acceptInline(result)
}

// ── Baidu Auto Cookie ──

const baiduCookieSteps = [
  { title: '打开百度网盘', desc: '打开官方登录页面' },
  { title: '登录账号', desc: '输入账号密码或扫码登录' },
  { title: '自动获取', desc: '登录成功后自动获取 Cookie' },
  { title: '保存账号', desc: '验证通过后点击“添加账号”' },
]

// ── Baidu OAuth ──

const baiduOAuthSteps = [
  { title: '打开授权页面', desc: '使用百度账号授权' },
  { title: '复制授权码', desc: '粘贴到输入框' },
  { title: '保存账号', desc: '换取 Token 后保存' },
]

type OAuthStep = 'code' | 'exchanging' | 'success' | 'failed'
const baiduOAuthStep = ref<OAuthStep>('code')
const baiduOAuthNickname = ref('')
const baiduOAuthCode = ref('')
const baiduOAuthOpening = ref(false)
const baiduOAuthError = ref('')
const baiduOAuthUrl = ref('')
const baiduOAuthResult = ref<BaiduLoginResult>({ success: false })
const baiduOAuthNeedsConfig = computed(() => /Client ID|Client Secret|API 配置|尚未配置/.test(baiduOAuthError.value))

async function openBaiduAuth() {
  const isCurrent = captureRequest('baidu-auth-url')
  if (!isCurrent()) return
  baiduOAuthOpening.value = true
  baiduOAuthError.value = ''
  try {
    const result = await electronApi.getBaiduAuthUrl()
    if (!isCurrent()) return
    if (!result.success) {
      baiduOAuthError.value = result.error || '无法打开百度授权页面'
      ElMessage.error(baiduOAuthError.value)
      return
    }
    baiduOAuthUrl.value = String(result.url || '')
    ElMessage.success('已在系统浏览器中打开百度授权页面')
  } catch (err) {
    if (!isCurrent()) return
    baiduOAuthError.value = err instanceof Error ? err.message : String(err)
    ElMessage.error(baiduOAuthError.value)
  } finally {
    if (isCurrent()) baiduOAuthOpening.value = false
  }
}

async function copyBaiduAuthUrl() {
  if (!baiduOAuthUrl.value) return
  await navigator.clipboard.writeText(baiduOAuthUrl.value)
  ElMessage.success('授权地址已复制')
}

async function openBaiduSettings() {
  emit('update:modelValue', false)
  await router.push({ path: '/settings', query: { section: 'accounts' } })
}

async function exchangeBaiduCode() {
  if (!baiduOAuthCode.value.trim()) {
    ElMessage.warning('请输入授权码')
    return false
  }
  const isCurrent = captureRequest('baidu-exchange')
  if (!isCurrent()) return false
  baiduOAuthStep.value = 'exchanging'
  baiduOAuthError.value = ''
  try {
    const result = await electronApi.loginBaidu(baiduOAuthCode.value.trim())
    if (!isCurrent()) return false
    baiduOAuthResult.value = result
    if (result.success) {
      baiduOAuthStep.value = 'success'
      return true
    }
    baiduOAuthStep.value = 'failed'
    baiduOAuthError.value = result.error || '授权失败'
    return false
  } catch (err) {
    if (!isCurrent()) return false
    baiduOAuthStep.value = 'failed'
    baiduOAuthError.value = String(err)
    return false
  }
}

function resetBaiduOAuth() {
  baiduOAuthStep.value = 'code'
  baiduOAuthCode.value = ''
  baiduOAuthError.value = ''
  baiduOAuthUrl.value = ''
  baiduOAuthResult.value = { success: false }
}

// ── Manual ──

const manualNickname = ref('')

const webdavServerUrl = ref('')

const webdavUsername = ref('')

const webdavPassword = ref('')

const webdavNickname = ref('')

const aliyunNickname = ref('')

const aliyunCode = ref('')

const aliyunRefreshToken = ref('')

const aliyunError = ref('')

const aliyunExchanging = ref(false)

const aliyunTokens = ref<{ access_token?: string; refresh_token?: string; expires_in?: number } | null>(null)

const pan123Nickname = ref('')

const pan123ClientId = ref('')

const pan123ClientSecret = ref('')


const aliyunWebNickname = ref('')

const aliyunWebRefreshToken = ref('')

const pan123Tokens = ref<{ accessToken?: string; expiresIn?: number } | null>(null)

const pan123Error = ref('')

async function fetchPan123Token(): Promise<boolean> {
  const isCurrent = captureRequest('pan123-token')
  if (!isCurrent()) return false
  pan123Error.value = ''
  try {
    const clientId = pan123ClientId.value.trim()
    const clientSecret = pan123ClientSecret.value.trim()
    if (!clientId || !clientSecret) throw new Error('请填写开放平台 Client ID 和 Client Secret')
    const result = await electronApi.pan123FetchToken({ clientId, clientSecret })
    if (!isCurrent()) return false
    if (!result.success || !result.tokens?.accessToken) throw new Error(result.error || '获取授权失败')
    pan123Tokens.value = result.tokens
    return true
  } catch (err) {
    if (!isCurrent()) return false
    pan123Error.value = String(err instanceof Error ? err.message : err)
    ElMessage.error(pan123Error.value)
    return false
  }
}

async function openAliyunSettings() {
  emit('update:modelValue', false)
  await router.push({ path: '/settings', query: { section: 'accounts' } })
}

async function exchangeAliyunCodeNow(): Promise<boolean> {
  if (!aliyunCode.value.trim()) { ElMessage.warning('请输入授权码'); return false }
  const isCurrent = captureRequest('aliyun-exchange')
  if (!isCurrent()) return false
  aliyunExchanging.value = true
  aliyunError.value = ''
  try {
    const result = await electronApi.aliyunExchangeCode(aliyunCode.value.trim())
    if (!isCurrent()) return false
    if (!result.success || !result.tokens) throw new Error(result.error || '换取授权失败')
    aliyunTokens.value = result.tokens
    return true
  } catch (err) {
    if (!isCurrent()) return false
    aliyunError.value = String(err instanceof Error ? err.message : err)
    return false
  } finally { if (isCurrent()) aliyunExchanging.value = false }
}
const manualCookie = ref('')
const manualToken = ref('')

// ── Xunlei Browser Login ──

const xunleiSteps = [
  { title: '打开迅雷授权页', desc: '使用官方网页登录授权' },
  { title: '登录账号', desc: '扫码或输入账号密码登录' },
  { title: '获取 Token', desc: '授权成功后自动获取访问 Token' },
  { title: '保存账号', desc: '验证通过后点击“添加账号”' },
]

// ── Confirm ──

async function onConfirm() {
  if (qrPlatform.value) return
  if (saving.value) return
  const isCurrent = captureRequest('save-account')
  if (!isCurrent()) return
  saving.value = true
  try {
    let params: AddAccountParams
    const platform = selectedPlatform.value

    if (platform === 'baidu' && activeMethod.value === 'oauth') {
      if (baiduOAuthStep.value === 'code' && !await exchangeBaiduCode()) return
      if (baiduOAuthStep.value !== 'success') { ElMessage.warning('请先完成授权'); return }
      params = {
        platform, nickname: baiduOAuthNickname.value || baiduOAuthResult.value.nickname || '百度账号',
        loginType: 'oauth',
        credential: {
          accessToken: baiduOAuthResult.value.accessToken,
          refreshToken: baiduOAuthResult.value.refreshToken,
          expiresAt: Date.now() + (baiduOAuthResult.value.expiresIn || 0) * 1000,
        },
      }
    } else if (platform === 'quark' || platform === 'baidu' || platform === 'uc') {
      const defaultName = { quark: '夸克账号', baidu: '百度账号', uc: 'UC账号' }[platform]
      if (activeMethod.value === 'auto') {
        const login = autoLogins[platform].state.value
        if (login.step !== 'success') { ElMessage.warning('请先完成登录'); return }
        const { nickname, cookies, userAgent } = login.result
        params = {
          platform, nickname: nickname || defaultName,
          loginType: 'cookie',
          credential: platform === 'quark' ? { cookies, userAgent } : { cookies },
          ...(platform === 'uc' ? {} : { userAgent }),
        }
      } else {
        const cookies = manualCookie.value.trim()
        if (!cookies) { ElMessage.warning('请输入 Cookie'); return }
        params = { platform, nickname: manualNickname.value || defaultName, loginType: 'cookie', credential: { cookies } }
      }
    } else if (platform === 'aliyun') {
      const refreshToken = aliyunRefreshToken.value.trim()
      if (refreshToken && aliyunCode.value.trim()) { ElMessage.warning('Refresh Token 和授权码请只填写一种'); return }
      if (refreshToken) {
        // 官方续期需要设置中配置的同一签发应用。
        params = {
          platform: 'aliyun', nickname: aliyunNickname.value.trim() || '阿里云盘账号',
          loginType: 'oauth',
          credential: { refreshToken },
        }
      } else {
        if (!aliyunTokens.value) { const ok = await exchangeAliyunCodeNow(); if (!ok) return }
        const tokens = aliyunTokens.value
        if (!tokens?.access_token) { ElMessage.warning('授权信息不完整，请重新换取授权'); return }
        params = {
          platform: 'aliyun', nickname: aliyunNickname.value.trim() || '阿里云盘账号',
          loginType: 'oauth',
          credential: {
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            expiresAt: Date.now() + (tokens.expires_in || 7200) * 1000,
          },
        }
      }
    } else if (platform === 'pan123') {
      if (!pan123Tokens.value) { const ok = await fetchPan123Token(); if (!ok) return }
      const tokens = pan123Tokens.value
      if (!tokens?.accessToken) { ElMessage.warning('授权信息不完整，请重新获取'); return }
      params = {
        platform: 'pan123', nickname: pan123Nickname.value.trim() || '123云盘账号',
        loginType: 'api_key',
        credential: {
          accessToken: tokens.accessToken,
          clientId: pan123ClientId.value.trim(),
          clientSecret: pan123ClientSecret.value.trim(),
          expiresAt: Date.now() + (tokens.expiresIn || 0) * 1000,
        },
      }
    } else if (platform === 'aliyun_web') {
      const refreshToken = aliyunWebRefreshToken.value.trim()
      if (!refreshToken) { ElMessage.warning('请粘贴网页版 Refresh Token'); return }
      params = {
        platform: 'aliyun_web', nickname: aliyunWebNickname.value.trim() || '阿里云盘·网页版',
        loginType: 'token',
        credential: { refreshToken },
      }
    } else if (platform === 'webdav') {
      const serverUrl = webdavServerUrl.value.trim()
      const username = webdavUsername.value.trim()
      const password = webdavPassword.value
      if (!serverUrl || !username || !password) { ElMessage.warning('请填写服务器地址、账号和密码'); return }
      params = {
        platform: 'webdav', nickname: webdavNickname.value.trim() || username,
        loginType: 'password',
        credential: { serverUrl, username, password },
      }
    } else if (platform === 'xunlei') {
      if (activeMethod.value === 'auto') {
        if (xunleiAuto.value.step !== 'success') { ElMessage.warning('请先完成登录'); return }
        params = {
          platform: 'xunlei', nickname: xunleiAuto.value.result.nickname || '迅雷账号',
          loginType: 'oauth',
          credential: {
            refreshToken: xunleiAuto.value.result.refreshToken,
            accessToken: xunleiAuto.value.result.accessToken,
            userId: xunleiAuto.value.result.userId,
          },
        }
      } else {
        if (!manualToken.value.trim()) { ElMessage.warning('请输入 Refresh Token'); return }
        params = {
          platform: 'xunlei', nickname: manualNickname.value || '迅雷账号',
          loginType: 'token',
          credential: { refreshToken: manualToken.value.trim() },
        }
      }
    } else {
      ElMessage.warning('不支持的平台')
      return
    }

    if (!isCurrent()) return
    const result = await electronApi.addAccount(params)
    if (!isCurrent()) return
    if (result.success) {
      ElMessage.success('账号添加成功')
      emit('update:modelValue', false)
      emit('success')
      resetForms()
    } else {
      ElMessage.error(result.error || '添加失败')
    }
  } catch (error) {
    if (isCurrent()) ElMessage.error(error instanceof Error ? error.message : String(error))
  } finally { if (isCurrent()) saving.value = false }
}

function resetForms() {
  invalidateRequests()
  selectedPlatform.value = 'quark'
  activeMethod.value = 'qr'
  resetLoginChoices()
  webdavServerUrl.value = ''
  webdavUsername.value = ''
  webdavPassword.value = ''
  webdavNickname.value = ''
  aliyunNickname.value = ''
  aliyunRefreshToken.value = ''
  aliyunCode.value = ''
  aliyunTokens.value = null
  aliyunError.value = ''
  aliyunWebNickname.value = ''
  aliyunWebRefreshToken.value = ''
  pan123Nickname.value = ''
  pan123ClientId.value = ''
  pan123ClientSecret.value = ''
  pan123Tokens.value = null
  pan123Error.value = ''
}

function onClose() { resetForms(); emit('update:modelValue', false) }

watch(() => props.modelValue, (open) => { if (!open) resetForms() }, { flush: 'sync' })
watch([selectedPlatform, activeMethod], invalidateRequests, { flush: 'sync' })
watch([pan123ClientId, pan123ClientSecret], () => { invalidateRequests(); pan123Tokens.value = null }, { flush: 'sync' })
watch([aliyunCode, aliyunRefreshToken], () => { invalidateRequests(); aliyunTokens.value = null }, { flush: 'sync' })
watch(baiduOAuthCode, () => {
  invalidateRequests()
  baiduOAuthResult.value = { success: false }
  baiduOAuthStep.value = 'code'
}, { flush: 'sync' })
onBeforeUnmount(() => { disposed = true; invalidateRequests() })
</script>

<style scoped>
.dialog-header p { margin-top: 6px; color: var(--pl-text-secondary); font-size: 13px; line-height: 1.6; }
.method-selector { flex-wrap: wrap; }
.dialog-header h2 {
  font-size: 18px;
  font-weight: 700;
  color: var(--pl-text);
  margin-bottom: 4px;
}

.form-section {
  margin-bottom: 16px;
}
.form-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--pl-text);
  margin-bottom: 6px;
}

/* ── Method selector ── */
.method-selector {
  display: flex;
  gap: 6px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--pl-hover);
  margin-bottom: 20px;
}

.auth-support-hint {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: -8px 0 16px;
  padding: 9px 11px;
  border: 1px solid var(--pl-primary-border);
  border-radius: 8px;
  color: var(--pl-text-secondary);
  background: var(--pl-primary-soft);
  font-size: 12px;
  line-height: 1.55;
}
.auth-support-hint svg { flex: 0 0 auto; margin-top: 2px; color: var(--pl-primary); }

.method-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border: 1px solid var(--pl-border);
  background: var(--pl-surface);
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--pl-text-secondary);
  cursor: pointer;
  transition: all 0.15s;
}
.method-btn:hover { border-color: var(--pl-border); background: var(--pl-surface-subtle); }
.method-btn.active { background: var(--pl-primary-soft); border-color: var(--pl-primary); color: var(--pl-primary); }

/* ── Method body ── */
.method-body {
  min-height: 280px;
}

/* ── Split layout ── */
.split-layout {
  display: flex;
  gap: 24px;
}

.steps-panel {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  background: var(--pl-surface-subtle);
  border-radius: 12px;
}

.step-item {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.step-num {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--pl-border);
  color: var(--pl-text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  flex-shrink: 0;
}
.step-num.done { background: var(--pl-success); color: #ffffff; }

.step-content { min-width: 0; }
.step-title { font-size: 13px; font-weight: 600; color: var(--pl-text); }
.step-desc { font-size: 12px; color: var(--pl-text-secondary); margin-top: 2px; line-height: 1.6; }

.action-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.status-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  background: var(--pl-hover);
  color: var(--pl-text-secondary);
  align-self: flex-start;
}
.status-tag.logging { background: var(--pl-warning-soft); color: var(--pl-warning); }
.status-tag.logging svg { animation: spin 1s linear infinite; }
.status-tag.success { background: var(--pl-success-soft); color: var(--pl-success); }
.status-tag.failed { background: var(--pl-danger-soft); color: var(--pl-danger); }

@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

.action-center {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
}
.action-center.success { color: var(--pl-success); }
.action-center.failed { color: var(--pl-danger); }
.nickname { font-size: 16px; font-weight: 600; color: var(--pl-text); }
.action-hint { font-size: 13px; color: var(--pl-text-muted); }

.oauth-error {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin: -4px 0 14px;
  padding: 10px 12px;
  border: 1px solid var(--pl-warning-border);
  border-radius: 8px;
  color: var(--pl-warning);
  background: var(--pl-surface);
  font-size: 12px;
  line-height: 1.55;
}
.oauth-error span { min-width: 0; }

.pulse-ring {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--pl-primary-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--pl-primary);
  animation: pulse 2s ease-in-out infinite;
}
@keyframes pulse { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.1); opacity: 0.7; } }

.security-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  margin-top: 16px;
  background: var(--pl-success-soft);
  border-radius: 8px;
  font-size: 12px;
  color: var(--pl-success);
}

.form-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ── Help steps ── */
.help-steps {
  background: var(--pl-surface-subtle);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.help-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--pl-text);
  margin-bottom: 4px;
}

.help-step {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--pl-text-secondary);
  line-height: 1.6;
}

.help-num {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--pl-border);
  color: var(--pl-text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--pl-font-xs);
  font-weight: 600;
  flex-shrink: 0;
}

.help-step strong {
  color: var(--pl-text);
}

.help-step kbd {
  display: inline-block;
  padding: 1px 5px;
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: 4px;
  font-size: var(--pl-font-xs);
  font-family: monospace;
  color: var(--pl-text);
}

.help-step code {
  display: inline-block;
  padding: 1px 5px;
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: 4px;
  font-size: var(--pl-font-xs);
  font-family: monospace;
  color: var(--pl-primary);
  word-break: break-all;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
