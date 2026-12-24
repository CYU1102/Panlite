<template>
  <div class="settings-page">
    <!-- Page header -->
    <div class="page-header">
      <div class="header-info">
        <div class="header-icon">
          <SettingsIcon :size="20" :stroke-width="1.5" />
        </div>
        <div>
          <h2>设置</h2>
          <p>调整网盘授权、传输速度、外观和快捷键</p>
        </div>
      </div>
    </div>

    <div v-if="settingsLoadError" class="settings-error" role="alert">
      <span>{{ settingsLoadError }}</span><el-button size="small" @click="loadSettings">重新读取</el-button>
    </div>
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="设置分类">
        <button v-for="category in settingCategories" :key="category.key" type="button"
          :class="{ active: activeCategory === category.key }" :aria-current="activeCategory === category.key ? 'page' : undefined"
          @click="activeCategory = category.key">
          <component :is="category.icon" :size="17" /><span>{{ category.label }}</span>
        </button>
        <p>主题、快捷键和剪贴板立即生效；其余修改后请保存。</p>
      </nav>
      <div ref="sectionsElement" class="settings-sections">
        <div class="category-heading"><h3>{{ currentCategory.label }}</h3><p>{{ currentCategory.description }}</p></div>
      <!-- Baidu OAuth settings -->
      <div v-show="activeCategory === 'accounts'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Key :size="16" />
          </div>
          <div>
            <h3>百度网盘授权（OAuth）</h3>
            <p>填好百度开放平台应用信息后即可授权登录</p>
          </div>
        </div>
        <div class="setting-body">
          <el-alert
            title="需先在百度网盘开放平台创建应用并开通 netdisk 权限，再把下方信息填进来。"
            type="info"
            :closable="false"
            show-icon
            class="oauth-config-alert"
          >
            <template #default>
              <el-button link type="primary" @click="electronApi.openExternal('https://yun.baidu.com/open/platform')">
                打开百度网盘开放平台
              </el-button>
            </template>
          </el-alert>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">Client ID</span>
              <span class="label-hint">百度开放平台应用的 AppKey</span>
            </div>
            <el-input v-model="form.baiduClientId" placeholder="百度 Client ID" style="width: 320px" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">Client Secret</span>
              <span class="label-hint">百度开放平台应用的 SecretKey（加密存储）</span>
            </div>
            <el-input v-model="form.baiduClientSecret" placeholder="百度 Client Secret" type="password" show-password style="width: 320px" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">Redirect URI</span>
              <span class="label-hint">桌面授权建议使用 oob，授权完成后页面会显示授权码</span>
            </div>
            <el-input v-model="form.baiduRedirectUri" placeholder="oob" style="width: 320px" />
          </div>
        </div>
      </div>

      <!-- Page size settings -->
      <div v-show="activeCategory === 'transfer'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Gauge :size="16" />
          </div>
          <div>
            <h3>列表加载与防限流</h3>
            <p>调整每次加载的文件数量和请求间隔</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">夸克 / UC 每次加载数量</span>
              <span class="label-hint">浏览目录或搜索时，每次拉取的文件条数</span>
            </div>
            <el-input-number v-model="form.quarkPageSize" :min="REQUEST_SETTING_LIMITS.quarkPageSize[0]" :max="REQUEST_SETTING_LIMITS.quarkPageSize[1]" :step="20" size="small" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">百度每次加载数量</span>
              <span class="label-hint">每次拉取返回的文件条数</span>
            </div>
            <el-input-number v-model="form.baiduPageSize" :min="REQUEST_SETTING_LIMITS.baiduPageSize[0]" :max="REQUEST_SETTING_LIMITS.baiduPageSize[1]" :step="50" size="small" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">请求间隔 (ms)</span>
              <span class="label-hint">翻页时的等待间隔，调大可减少网盘限流</span>
            </div>
            <el-input-number v-model="form.requestDelayMs" :min="REQUEST_SETTING_LIMITS.requestDelayMs[0]" :max="REQUEST_SETTING_LIMITS.requestDelayMs[1]" :step="100" size="small" />
          </div>
        </div>
      </div>

      <!-- AliyunDrive open platform (optional, collapsed) -->
      <div v-show="activeCategory === 'accounts'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Cloud :size="16" />
          </div>
          <div>
            <h3>阿里云盘</h3>
            <p>仅使用自己申请的开放平台应用时才需要填写；网页版登录不用配置</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">自有开放平台应用</span>
              <span class="label-hint">添加开放平台账号前请配置；阿里云盘网页版使用独立的登录方式</span>
            </div>
            <el-button size="small" @click="showAliyunAdvanced = !showAliyunAdvanced">{{ showAliyunAdvanced ? '收起' : '展开高级选项' }}</el-button>
          </div>
          <template v-if="showAliyunAdvanced">
            <div class="setting-row">
              <div class="setting-label">
                <span class="label-text">Client ID</span>
              </div>
              <el-input v-model="form.aliyunClientId" placeholder="Client ID" style="width: 320px" />
            </div>
            <div class="setting-row">
              <div class="setting-label">
                <span class="label-text">Client Secret</span>
              </div>
              <el-input v-model="form.aliyunClientSecret" type="password" show-password autocomplete="off" placeholder="Client Secret" style="width: 320px" />
            </div>
          </template>
        </div>
      </div>

      <!-- Appearance -->
      <div v-show="activeCategory === 'appearance'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Moon :size="16" />
          </div>
          <div>
            <h3>外观</h3>
            <p>选择浅色或深色界面主题，立即生效</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">界面主题</span>
              <span class="label-hint">也可以在侧栏底部切换，主题立即生效</span>
            </div>
            <el-radio-group :model-value="appStore.theme" @update:model-value="(v: string) => appStore.setTheme(v as 'light' | 'dark')">
              <el-radio-button value="light">浅色</el-radio-button>
              <el-radio-button value="dark">深色</el-radio-button>
            </el-radio-group>
          </div>
        </div>
      </div>

      <!-- Transfer engine -->
      <div v-show="activeCategory === 'transfer'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Gauge :size="16" />
          </div>
          <div>
            <h3>传输引擎</h3>
            <p>大文件会自动分块下载，也可以在这里限制速度或指定夜间传输时段</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">并行分块数</span>
              <span class="label-hint">1-8，数值越大对服务器压力越大</span>
            </div>
            <el-input-number v-model="form.transferParallelChunks" :min="1" :max="8" size="small" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">并发迁移文件数</span>
              <span class="label-hint">跨网盘迁移时同时处理的文件数（1-4），过大易触发平台限流</span>
            </div>
            <el-input-number v-model="form.transferParallelFiles" :min="1" :max="4" size="small" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">限速（MB/s）</span>
              <span class="label-hint">0 表示不限速；限制跨网盘迁移中的直链下载总速率</span>
            </div>
            <el-input-number v-model="form.transferSpeedLimitMbps" :min="0" :max="2048" size="small" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">定时传输时段</span>
              <span class="label-hint">HH:MM-HH:MM，支持跨午夜；等待时段的任务不占运行名额，保存后立即重算；留空不限</span>
            </div>
            <el-input v-model="form.transferScheduledWindow" placeholder="例如 02:00-08:00" style="width: 220px" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">时段结束后自动暂停</span>
              <span class="label-hint">到点后等当前文件传完自动暂停，下一个时段接着传；手动暂停的不受影响</span>
            </div>
            <el-switch v-model="form.transferPauseAtWindowEnd" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">传输临时目录</span>
              <span class="label-hint">跨网盘迁移的中转文件位置；留空使用系统临时目录。迁移开始前会按最大单文件检查剩余空间</span>
            </div>
            <el-input v-model="form.transferTempDir" placeholder="例如 D:\PanLiteTemp" style="width: 320px" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">分享订阅检查间隔（分钟）</span>
              <span class="label-hint">每隔多久检查订阅链接的新文件，最短 5 分钟</span>
            </div>
            <el-input-number v-model="form.shareSubscriptionIntervalMinutes" :min="5" :max="1440" size="small" />
          </div>
        </div>
      </div>

      <!-- Global shortcuts -->
      <div v-show="activeCategory === 'general'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Command :size="16" />
          </div>
          <div>
            <h3>全局快捷键</h3>
            <p>应用在后台时也能呼出 PanLite</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">启用全局快捷键</span>
              <span class="label-hint">显示/隐藏窗口 Ctrl+Alt+P · 快速搜索 Ctrl+Alt+F · 批量转存 Ctrl+Alt+B</span>
            </div>
            <el-switch v-model="globalShortcutsEnabled" @change="onGlobalShortcutsToggle" />
          </div>
        </div>
      </div>

      <!-- Clipboard monitor -->
      <div v-show="activeCategory === 'general'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <ClipboardList :size="16" />
          </div>
          <div>
            <h3>剪贴板监听</h3>
            <p>复制网盘分享链接时自动弹出批量转存入口</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">启用剪贴板监听</span>
              <span class="label-hint">支持百度、夸克、UC、迅雷分享链接，10 分钟内不会重复提醒同一链接</span>
            </div>
            <el-switch v-model="clipboardMonitorEnabled" @change="onClipboardMonitorToggle" />
          </div>
        </div>
      </div>

      <!-- Ad filter settings -->
      <div v-show="activeCategory === 'search'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Shield :size="16" />
          </div>
          <div>
            <h3>广告过滤</h3>
            <p>转存后自动扫描并删除广告文件（参考 xinyue-search）</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">启用广告过滤</span>
              <span class="label-hint">转存后自动检查文件名是否包含广告关键词</span>
            </div>
            <el-switch v-model="form.adFilterEnabled" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <span class="label-text">广告关键词</span>
              <span class="label-hint">逗号分隔，文件名包含任一关键词则视为广告</span>
            </div>
            <el-input
              v-model="form.bannedKeywords"
              type="textarea"
              :rows="3"
              placeholder="公众号,微信,关注,广告,推广..."
              style="width: 320px"
              :disabled="!form.adFilterEnabled"
            />
          </div>
        </div>
      </div>

      <!-- Search Sources -->
      <div v-show="activeCategory === 'search'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Search :size="16" />
          </div>
          <div>
            <h3>搜索源管理</h3>
            <p>配置全网资源搜索的数据源</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="search-sources-toolbar">
            <el-button size="small" type="primary" @click="searchSources.openAdd">
              <Plus :size="14" style="margin-right: 4px" />
              添加搜索源
            </el-button>
            <el-button size="small" type="success" @click="batchImportVisible = true">
              <Upload :size="14" style="margin-right: 4px" />
              批量导入
            </el-button>
            <el-button size="small" type="danger" @click="searchSources.deleteSelected" :disabled="searchSources.selectedRows.length === 0">
              <Delete :size="14" style="margin-right: 4px" />
              批量删除 ({{ searchSources.selectedRows.length }})
            </el-button>
            <el-button size="small" @click="searchSources.load">刷新</el-button>
          </div>
          <el-table :data="searchSources.rows" size="small" max-height="300" stripe @selection-change="searchSources.setSelection">
            <el-table-column type="selection" width="40" />
            <el-table-column prop="name" label="名称" width="120" />
            <el-table-column prop="type" label="类型" width="60">
              <template #default="{ row }">
                <el-tag :type="row.type === 'api' ? 'primary' : 'success'" size="small">{{ row.type }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="platform" label="平台" width="80">
              <template #default="{ row }">{{ getPlatformLabel(row.platform) }}</template>
            </el-table-column>
            <el-table-column prop="category" label="分类" width="120" />
            <el-table-column prop="url" label="URL" show-overflow-tooltip />
            <el-table-column prop="status" label="状态" width="60">
              <template #default="{ row }">
                <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small">{{ row.status === 1 ? '启用' : '禁用' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="150">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="searchSources.openEdit(row)">编辑</el-button>
                <el-button link type="success" size="small" @click="onTestSource(row)">测试</el-button>
                <el-button link type="danger" size="small" @click="searchSources.deleteRow(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>

      <!-- Search Source Dialog -->
      <el-dialog v-model="searchSources.dialogVisible" :title="searchSources.draft.id ? '编辑搜索源' : '添加搜索源'" width="560px">
        <el-form label-width="80px" size="small">
          <el-form-item label="名称">
            <el-input v-model="searchSources.draft.name" placeholder="搜索源名称" />
          </el-form-item>
          <el-form-item label="类型">
            <el-select v-model="searchSources.draft.type" style="width: 100%">
              <el-option label="API (JSON)" value="api" />
              <el-option label="HTML (网页)" value="html" />
            </el-select>
          </el-form-item>
          <el-form-item label="平台">
            <el-select v-model="searchSources.draft.platform" style="width: 100%">
              <el-option label="夸克网盘" value="quark" />
              <el-option label="百度网盘" value="baidu" />
              <el-option label="UC网盘" value="uc" />
              <el-option label="迅雷网盘" value="xunlei" />
              <el-option label="全部" value="all" />
            </el-select>
          </el-form-item>
          <el-form-item label="URL">
            <el-input v-model="searchSources.draft.url" placeholder="搜索 URL，用 {keyword} 作为关键词占位符" />
          </el-form-item>
          <el-form-item label="请求方式" v-if="searchSources.draft.type === 'api'">
            <el-select v-model="searchSources.draft.method" style="width: 100%">
              <el-option label="GET" value="GET" />
              <el-option label="POST" value="POST" />
            </el-select>
          </el-form-item>
          <el-form-item label="请求参数" v-if="searchSources.draft.type === 'api'">
            <el-input v-model="searchSources.draft.params" type="textarea" :rows="2" placeholder='{"key": "{keyword}"}' />
          </el-form-item>
          <el-form-item label="请求头" v-if="searchSources.draft.type === 'api'">
            <el-input v-model="searchSources.draft.headers" type="textarea" :rows="2" placeholder='{"Authorization": "Bearer xxx"}' />
          </el-form-item>
          <el-form-item label="字段映射" v-if="searchSources.draft.type === 'api'">
            <el-input v-model="searchSources.draft.field_map" type="textarea" :rows="3" placeholder='{"list_path": "data.list", "fields": {"title": "name", "url": "link"}}' />
          </el-form-item>
          <el-form-item label="最大结果" >
            <el-input-number v-model="searchSources.draft.max_count" :min="1" :max="100" />
          </el-form-item>
          <el-form-item label="权重">
            <el-input-number v-model="searchSources.draft.weight" :min="0" :max="999" />
          </el-form-item>
          <el-form-item label="状态">
            <el-switch v-model="searchSources.draft.status" :active-value="1" :inactive-value="0" active-text="启用" inactive-text="禁用" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="searchSources.dialogVisible = false">取消</el-button>
          <el-button type="primary" @click="searchSources.save">保存</el-button>
        </template>
      </el-dialog>

      <!-- Batch Import Dialog -->
      <el-dialog v-model="batchImportVisible" title="批量导入资源站" width="600px">
        <div class="batch-import-hint">
          <p>粘贴网址（每行一个），系统自动保存为资源站：</p>
          <p class="form-hint">只保留网址，其他格式自动过滤</p>
        </div>
        <el-input
          v-model="batchImportText"
          type="textarea"
          :rows="12"
          placeholder="每行一个网址，例如：
https://www.xunjiso.com
https://www.soali.net
https://pan.funletu.com"
        />
        <template #footer>
          <el-button @click="batchImportVisible = false">取消</el-button>
          <el-button type="primary" @click="onBatchImport" :loading="batchImporting">
            导入 ({{ batchImportUrls.length }} 个)
          </el-button>
        </template>
      </el-dialog>

      <!-- TG Channels -->
      <div v-show="activeCategory === 'search'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Hash :size="16" />
          </div>
          <div>
            <h3>TG频道订阅</h3>
            <p>从Telegram频道搜索网盘资源（无需第三方API）</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="search-sources-toolbar">
            <el-button size="small" type="primary" @click="tgChannels.openAdd">
              <Plus :size="14" style="margin-right: 4px" />
              添加频道
            </el-button>
            <el-button size="small" type="danger" @click="tgChannels.deleteSelected" :disabled="tgChannels.selectedRows.length === 0">
              <Delete :size="14" style="margin-right: 4px" />
              批量删除 ({{ tgChannels.selectedRows.length }})
            </el-button>
            <el-button size="small" @click="tgChannels.load">刷新</el-button>
          </div>
          <el-table :data="tgChannels.rows" size="small" max-height="300" stripe @selection-change="tgChannels.setSelection">
            <el-table-column type="selection" width="40" />
            <el-table-column prop="name" label="名称" width="120" />
            <el-table-column prop="channel" label="频道" width="150" />
            <el-table-column prop="platform" label="平台" width="80">
              <template #default="{ row }">{{ getPlatformLabel(row.platform) }}</template>
            </el-table-column>
            <el-table-column prop="weight" label="权重" width="60" />
            <el-table-column prop="status" label="状态" width="60">
              <template #default="{ row }">
                <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small">{{ row.status === 1 ? '启用' : '禁用' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="tgChannels.openEdit(row)">编辑</el-button>
                <el-button link type="danger" size="small" @click="tgChannels.deleteRow(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>

      <!-- TG Channel Dialog -->
      <el-dialog v-model="tgChannels.dialogVisible" :title="tgChannels.draft.id ? '编辑TG频道' : '添加TG频道'" width="480px">
        <el-form label-width="80px" size="small">
          <el-form-item label="名称">
            <el-input v-model="tgChannels.draft.name" placeholder="频道名称" />
          </el-form-item>
          <el-form-item label="频道">
            <el-input v-model="tgChannels.draft.channel" placeholder="频道名（不含 https://t.me/）" />
          </el-form-item>
          <el-form-item label="平台">
            <el-select v-model="tgChannels.draft.platform" style="width: 100%">
              <el-option label="夸克网盘" value="quark" />
              <el-option label="百度网盘" value="baidu" />
              <el-option label="UC网盘" value="uc" />
              <el-option label="迅雷网盘" value="xunlei" />
            </el-select>
          </el-form-item>
          <el-form-item label="最大结果">
            <el-input-number v-model="tgChannels.draft.max_count" :min="1" :max="100" />
          </el-form-item>
          <el-form-item label="权重">
            <el-input-number v-model="tgChannels.draft.weight" :min="0" :max="999" />
          </el-form-item>
          <el-form-item label="状态">
            <el-switch v-model="tgChannels.draft.status" :active-value="1" :inactive-value="0" active-text="启用" inactive-text="禁用" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="tgChannels.dialogVisible = false">取消</el-button>
          <el-button type="primary" @click="tgChannels.save">保存</el-button>
        </template>
      </el-dialog>

      <!-- Crawler Sources -->
      <div v-show="activeCategory === 'search'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Globe :size="16" />
          </div>
          <div>
            <h3>网页爬虫源</h3>
            <p>配置网页爬虫提取网盘资源（支持自定义CSS选择器）</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="search-sources-toolbar">
            <el-button size="small" type="primary" @click="crawlerSources.openAdd">
              <Plus :size="14" style="margin-right: 4px" />
              添加爬虫源
            </el-button>
            <el-button size="small" type="danger" @click="crawlerSources.deleteSelected" :disabled="crawlerSources.selectedRows.length === 0">
              <Delete :size="14" style="margin-right: 4px" />
              批量删除 ({{ crawlerSources.selectedRows.length }})
            </el-button>
            <el-button size="small" @click="crawlerSources.load">刷新</el-button>
          </div>
          <el-table :data="crawlerSources.rows" size="small" max-height="300" stripe @selection-change="crawlerSources.setSelection">
            <el-table-column type="selection" width="40" />
            <el-table-column prop="name" label="名称" width="120" />
            <el-table-column prop="platform" label="平台" width="80">
              <template #default="{ row }">{{ getPlatformLabel(row.platform) }}</template>
            </el-table-column>
            <el-table-column prop="html_type" label="提取方式" width="80">
              <template #default="{ row }">
                <el-tag :type="row.html_type === 0 ? 'primary' : 'warning'" size="small">{{ row.html_type === 0 ? '直接' : '详情页' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="url" label="URL" show-overflow-tooltip />
            <el-table-column prop="status" label="状态" width="60">
              <template #default="{ row }">
                <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small">{{ row.status === 1 ? '启用' : '禁用' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="crawlerSources.openEdit(row)">编辑</el-button>
                <el-button link type="danger" size="small" @click="crawlerSources.deleteRow(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>

      <!-- Crawler Source Dialog -->
      <el-dialog v-model="crawlerSources.dialogVisible" :title="crawlerSources.draft.id ? '编辑爬虫源' : '添加爬虫源'" width="600px">
        <el-form label-width="100px" size="small">
          <el-form-item label="名称">
            <el-input v-model="crawlerSources.draft.name" placeholder="爬虫源名称" />
          </el-form-item>
          <el-form-item label="搜索URL">
            <el-input v-model="crawlerSources.draft.url" placeholder="搜索URL，用 {keyword} 作为关键词占位符" />
          </el-form-item>
          <el-form-item label="平台">
            <el-select v-model="crawlerSources.draft.platform" style="width: 100%">
              <el-option label="夸克网盘" value="quark" />
              <el-option label="百度网盘" value="baidu" />
              <el-option label="UC网盘" value="uc" />
              <el-option label="迅雷网盘" value="xunlei" />
            </el-select>
          </el-form-item>
          <el-form-item label="提取方式">
            <el-select v-model="crawlerSources.draft.html_type" style="width: 100%">
              <el-option label="直接提取（列表页包含链接）" :value="0" />
              <el-option label="详情页提取（需要进入详情页）" :value="1" />
            </el-select>
          </el-form-item>
          <el-divider content-position="left">选择器配置（格式：tag+class）</el-divider>
          <el-form-item label="列表项">
            <el-input v-model="crawlerSources.draft.html_item" placeholder="div+resource-item" />
            <div class="form-hint">列表项的标签和类名，如 div+resource-item</div>
          </el-form-item>
          <el-form-item label="标题">
            <el-input v-model="crawlerSources.draft.html_title" placeholder="h3+title" />
            <div class="form-hint">标题的标签和类名，如 h3+title</div>
          </el-form-item>
          <el-form-item label="详情链接" v-if="crawlerSources.draft.html_type === 1">
            <el-input v-model="crawlerSources.draft.html_url" placeholder="a+detail-link" />
            <div class="form-hint">详情页链接的标签和类名，如 a+detail-link</div>
          </el-form-item>
          <el-form-item label="内容区域">
            <el-input v-model="crawlerSources.draft.html_url2" placeholder="div+content" />
            <div class="form-hint">内容区域的标签和类名，如 div+content</div>
          </el-form-item>
          <el-divider content-position="left">其他设置</el-divider>
          <el-form-item label="最大结果">
            <el-input-number v-model="crawlerSources.draft.max_count" :min="1" :max="100" />
          </el-form-item>
          <el-form-item label="权重">
            <el-input-number v-model="crawlerSources.draft.weight" :min="0" :max="999" />
          </el-form-item>
          <el-form-item label="状态">
            <el-switch v-model="crawlerSources.draft.status" :active-value="1" :inactive-value="0" active-text="启用" inactive-text="禁用" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="crawlerSources.dialogVisible = false">取消</el-button>
          <el-button type="primary" @click="crawlerSources.save">保存</el-button>
        </template>
      </el-dialog>

      <!-- KK Sources -->
      <div v-show="activeCategory === 'search'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Zap :size="16" />
          </div>
          <div>
            <h3>KK搜索源</h3>
            <p>使用 kkkba.com 接口搜索资源（支持夸克、百度）</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="search-sources-toolbar">
            <el-button size="small" type="primary" @click="kkSources.openAdd">
              <Plus :size="14" style="margin-right: 4px" />
              添加KK源
            </el-button>
            <el-button size="small" type="danger" @click="kkSources.deleteSelected" :disabled="kkSources.selectedRows.length === 0">
              <Delete :size="14" style="margin-right: 4px" />
              批量删除 ({{ kkSources.selectedRows.length }})
            </el-button>
            <el-button size="small" @click="kkSources.load">刷新</el-button>
          </div>
          <el-table :data="kkSources.rows" size="small" max-height="300" stripe @selection-change="kkSources.setSelection">
            <el-table-column type="selection" width="40" />
            <el-table-column prop="name" label="名称" width="120" />
            <el-table-column prop="platform" label="平台" width="80">
              <template #default="{ row }">{{ getPlatformLabel(row.platform) }}</template>
            </el-table-column>
            <el-table-column prop="api_type" label="接口类型" width="100">
              <template #default="{ row }">
                <el-tag :type="row.api_type === 0 ? 'primary' : row.api_type === 1 ? 'success' : 'warning'" size="small">
                  {{ row.api_type === 0 ? '全部' : row.api_type === 1 ? '句子' : '搜索' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="weight" label="权重" width="60" />
            <el-table-column prop="status" label="状态" width="60">
              <template #default="{ row }">
                <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small">{{ row.status === 1 ? '启用' : '禁用' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="kkSources.openEdit(row)">编辑</el-button>
                <el-button link type="danger" size="small" @click="kkSources.deleteRow(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>

      <!-- KK Source Dialog -->
      <el-dialog v-model="kkSources.dialogVisible" :title="kkSources.draft.id ? '编辑KK源' : '添加KK源'" width="480px">
        <el-form label-width="80px" size="small">
          <el-form-item label="名称">
            <el-input v-model="kkSources.draft.name" placeholder="KK源名称" />
          </el-form-item>
          <el-form-item label="平台">
            <el-select v-model="kkSources.draft.platform" style="width: 100%">
              <el-option label="夸克网盘" value="quark" />
              <el-option label="百度网盘" value="baidu" />
            </el-select>
          </el-form-item>
          <el-form-item label="接口类型">
            <el-select v-model="kkSources.draft.api_type" style="width: 100%">
              <el-option label="全部接口" :value="0" />
              <el-option label="句子接口" :value="1" />
              <el-option label="搜索接口" :value="2" />
            </el-select>
          </el-form-item>
          <el-form-item label="最大结果">
            <el-input-number v-model="kkSources.draft.max_count" :min="1" :max="100" />
          </el-form-item>
          <el-form-item label="权重">
            <el-input-number v-model="kkSources.draft.weight" :min="0" :max="999" />
          </el-form-item>
          <el-form-item label="状态">
            <el-switch v-model="kkSources.draft.status" :active-value="1" :inactive-value="0" active-text="启用" inactive-text="禁用" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="kkSources.dialogVisible = false">取消</el-button>
          <el-button type="primary" @click="kkSources.save">保存</el-button>
        </template>
      </el-dialog>

      <!-- About -->
      <div v-show="activeCategory === 'about'" class="setting-card">
        <div class="setting-header">
          <div class="setting-icon">
            <Info :size="16" />
          </div>
          <div>
            <h3>关于</h3>
            <p>PanLite 网盘管理与跨云端传输工具</p>
          </div>
        </div>
        <div class="setting-body">
          <div class="about-info">
            <div class="about-intro">
              <strong>PanLite</strong>
              <span>统一管理多个网盘账号，在本地完成文件浏览、上传下载、任务调度和跨网盘迁移。</span>
            </div>
            <div class="about-row">
              <span class="about-label">版本</span>
              <span class="about-value">{{ appVersion }}</span>
            </div>
            <div class="about-row">
              <span class="about-label">应用更新</span>
              <AppUpdate />
            </div>
            <div class="about-row">
              <span class="about-label">技术栈</span>
              <span class="about-value">Electron + Vue 3 + TypeScript</span>
            </div>
            <div class="about-row">
              <span class="about-label">运行平台</span>
              <span class="about-value">Windows x64 桌面端</span>
            </div>
            <div class="about-row">
              <span class="about-label">支持平台</span>
              <div class="about-platforms">
                <span class="platform-chip quark">夸克网盘</span>
                <span class="platform-chip baidu">百度网盘</span>
                <span class="platform-chip uc">UC 网盘</span>
                <span class="platform-chip xunlei">迅雷网盘</span>
              </div>
            </div>
            <div class="about-row">
              <span class="about-label">核心能力</span>
              <span class="about-value about-value-wrap">文件管理 · 官方上传下载 · 跨网盘迁移 · 任务队列 · 资源搜索</span>
            </div>
            <div class="about-row">
              <span class="about-label">数据与安全</span>
              <span class="about-value about-value-wrap">账号信息加密保存在本机数据库，请求只发往对应网盘官方服务器</span>
            </div>
            <div class="about-row">
              <span class="about-label">许可证</span>
              <span class="about-value">MIT License</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    </div>
    <!-- Save button -->
    <div class="save-bar">
      <span class="save-state" role="status" :class="{ pending: hasChanges, failed: lastSaveError }">
        {{ lastSaveError || (saving ? '正在保存…' : !settingsLoaded ? settingsLoadError ? '设置尚未载入' : '正在读取设置…' : hasChanges ? '有未保存的修改' : lastSavedAt ? `已保存 · ${lastSavedAt}` : '所有修改已保存') }}
      </span>
      <el-button type="primary" @click="onSave" :loading="saving" :disabled="!settingsLoaded || (!hasChanges && !lastSaveError)">
        <Save :size="14" style="margin-right: 4px" />
        保存设置
      </el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch, markRaw } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import {
  Settings as SettingsIcon, Gauge, Info, Save, Key, Shield, Search, Plus, Delete, Hash, Globe, Zap, Upload, ClipboardList, Moon, Command, Cloud,
} from 'lucide-vue-next'
import { PLATFORM_LABELS, DEFAULT_BANNED_KEYWORDS } from '@shared/constants'
import { DEFAULT_REQUEST_SETTINGS, REQUEST_SETTING_LIMITS, type RequestSettings } from '@shared/request-settings'
import { electronApi } from '../api/ipc'
import { useSourceManager } from '../composables/useSourceManager'
import { useAppStore } from '../stores/app'
import AppUpdate from '../components/AppUpdate.vue'

const appStore = useAppStore()
const route = useRoute()
const settingCategories = [
  { key: 'appearance', label: '外观', icon: markRaw(Moon), description: '选择适合你的界面主题。' },
  { key: 'general', label: '通用', icon: markRaw(Command), description: '快捷键与剪贴板，让常用操作更方便。' },
  { key: 'transfer', label: '请求与传输', icon: markRaw(Gauge), description: '分页、并发、传输时段与临时文件位置。' },
  { key: 'search', label: '搜索与过滤', icon: markRaw(Search), description: '管理搜索来源、订阅和文件过滤规则。' },
  { key: 'accounts', label: '账号授权', icon: markRaw(Key), description: '配置网盘开放平台的应用凭证。' },
  { key: 'about', label: '关于与更新', icon: markRaw(Info), description: '版本信息、更新与应用说明。' },
]
const activeCategory = ref(settingCategories.some(item => item.key === route.query.section) ? String(route.query.section) : 'appearance')
const currentCategory = computed(() => settingCategories.find(item => item.key === activeCategory.value) || settingCategories[0])
const sectionsElement = ref<HTMLElement>()
watch(activeCategory, () => { if (sectionsElement.value) sectionsElement.value.scrollTop = 0 })
watch(() => route.query.section, section => { if (settingCategories.some(item => item.key === section)) activeCategory.value = String(section) })

// 版本号由 vite define 注入，避免硬编码过期
const appVersion = __APP_VERSION__

const saving = ref(false)
const settingsLoaded = ref(false)
const settingsLoadError = ref('')
const savedForm = ref('')
const lastSavedAt = ref('')
const lastSaveError = ref('')

const defaultForm = {
  baiduClientId: '',
  baiduClientSecret: '',
  baiduRedirectUri: 'oob',
  ...DEFAULT_REQUEST_SETTINGS,
  adFilterEnabled: true,
  bannedKeywords: DEFAULT_BANNED_KEYWORDS,
  aliyunClientId: '',
  aliyunClientSecret: '',
  transferParallelChunks: 4,
  transferParallelFiles: 2,
  transferSpeedLimitMbps: 0,
  transferScheduledWindow: '',
  transferPauseAtWindowEnd: false,
  transferTempDir: '',
  shareSubscriptionIntervalMinutes: 15,
}
const form = reactive({ ...defaultForm })
let settingsReadVersion = 0
let disposed = false
const hasChanges = computed(() => settingsLoaded.value && savedForm.value !== JSON.stringify(form))

const SETTINGS_KEYS = [
  'baiduClientId',
  'baiduClientSecret',
  'baiduRedirectUri',
  'quarkPageSize',
  'baiduPageSize',
  'requestDelayMs',
  'adFilterEnabled',
  'bannedKeywords',
  'aliyunClientId',
  'aliyunClientSecret',
  'transferParallelChunks',
  'transferParallelFiles',
  'transferSpeedLimitMbps',
  'transferScheduledWindow',
  'transferPauseAtWindowEnd',
  'transferTempDir',
  'shareSubscriptionIntervalMinutes',
] as const

const formEditVersions: Partial<Record<typeof SETTINGS_KEYS[number], number>> = {}
let applyingSettingsRead = false
for (const key of SETTINGS_KEYS) {
  watch(() => form[key], () => {
    if (!applyingSettingsRead) formEditVersions[key] = (formEditVersions[key] || 0) + 1
  }, { flush: 'sync' })
}

function clampRequestSetting(key: keyof RequestSettings, value: unknown): number {
  const [min, max] = REQUEST_SETTING_LIMITS[key]
  return clampTransferNumber(value, DEFAULT_REQUEST_SETTINGS[key], min, max)
}

function clampTransferNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

async function loadSettings() {
  const version = ++settingsReadVersion
  const editsBeforeRead = { ...formEditVersions }
  const previousBaseline = settingsLoaded.value ? JSON.parse(savedForm.value) as typeof defaultForm : defaultForm
  const dirtyBeforeRead = new Set(SETTINGS_KEYS.filter(key => settingsLoaded.value
    ? form[key] !== previousBaseline[key] : (formEditVersions[key] || 0) > 0))
  settingsLoadError.value = ''
  try {
    const result = await electronApi.getAllSettings()
    if (disposed || version !== settingsReadVersion) return
    if (result.success && result.settings) {
      const s = result.settings
      const loadedForm = { ...defaultForm }
      if (s.baiduClientId !== undefined) loadedForm.baiduClientId = s.baiduClientId
      if (s.baiduClientSecret !== undefined) loadedForm.baiduClientSecret = s.baiduClientSecret
      if (s.baiduRedirectUri !== undefined) loadedForm.baiduRedirectUri = s.baiduRedirectUri
      if (s.quarkPageSize !== undefined) loadedForm.quarkPageSize = clampRequestSetting('quarkPageSize', s.quarkPageSize)
      if (s.baiduPageSize !== undefined) loadedForm.baiduPageSize = clampRequestSetting('baiduPageSize', s.baiduPageSize)
      if (s.requestDelayMs !== undefined) loadedForm.requestDelayMs = clampRequestSetting('requestDelayMs', s.requestDelayMs)
      if (s.adFilterEnabled !== undefined) loadedForm.adFilterEnabled = s.adFilterEnabled !== 'false'
      if (s.bannedKeywords !== undefined) loadedForm.bannedKeywords = s.bannedKeywords
      if (s.aliyunClientId !== undefined) loadedForm.aliyunClientId = s.aliyunClientId
      if (s.aliyunClientSecret !== undefined) loadedForm.aliyunClientSecret = s.aliyunClientSecret
      if (s.transferParallelChunks !== undefined) loadedForm.transferParallelChunks = clampTransferNumber(s.transferParallelChunks, 4, 1, 8)
      if (s.transferParallelFiles !== undefined) loadedForm.transferParallelFiles = clampTransferNumber(s.transferParallelFiles, 2, 1, 4)
      if (s.transferSpeedLimitMbps !== undefined) loadedForm.transferSpeedLimitMbps = clampTransferNumber(s.transferSpeedLimitMbps, 0, 0, 2048)
      if (s.transferScheduledWindow !== undefined) loadedForm.transferScheduledWindow = s.transferScheduledWindow
      if (s.transferPauseAtWindowEnd !== undefined) loadedForm.transferPauseAtWindowEnd = s.transferPauseAtWindowEnd === 'true'
      if (s.transferTempDir !== undefined) loadedForm.transferTempDir = s.transferTempDir
      if (s.shareSubscriptionIntervalMinutes !== undefined) {
        loadedForm.shareSubscriptionIntervalMinutes = clampTransferNumber(s.shareSubscriptionIntervalMinutes, 15, 5, 1440)
      }
      // A read supplies the persisted baseline, not permission to discard
      // edits made while its IPC response was pending.
      applyingSettingsRead = true
      try {
        for (const key of SETTINGS_KEYS) {
          if (!dirtyBeforeRead.has(key) && formEditVersions[key] === editsBeforeRead[key]) Object.assign(form, { [key]: loadedForm[key] })
        }
      } finally { applyingSettingsRead = false }
      savedForm.value = JSON.stringify(loadedForm)
      settingsLoaded.value = true
    } else {
      settingsLoadError.value = result.error || '设置读取失败，请重新读取后再修改。'
    }
  } catch (err) {
    if (disposed || version !== settingsReadVersion) return
    console.error('Failed to load settings:', err)
    settingsLoadError.value = '设置读取失败，请重新读取后再修改。'
  }
}

async function onSave() {
  if (saving.value || !settingsLoaded.value) return
  saving.value = true
  lastSaveError.value = ''
  try {
    form.quarkPageSize = clampRequestSetting('quarkPageSize', form.quarkPageSize)
    form.baiduPageSize = clampRequestSetting('baiduPageSize', form.baiduPageSize)
    form.requestDelayMs = clampRequestSetting('requestDelayMs', form.requestDelayMs)
    const draft = { ...form }
    for (const key of SETTINGS_KEYS) {
      const value = String(draft[key])
      const result = await electronApi.setSetting(key, value)
      if (!result.success) throw new Error(result.error || `无法保存设置：${key}`)
    }
    savedForm.value = JSON.stringify(draft)
    lastSavedAt.value = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    ElMessage.success('设置已保存')
  } catch (err) {
    lastSaveError.value = '保存失败，修改尚未全部写入，请重试。'
    ElMessage.error('保存失败: ' + String(err))
  } finally {
    saving.value = false
  }
}

onMounted(loadSettings)
onBeforeUnmount(() => { disposed = true; settingsReadVersion++ })

// ---- Clipboard monitor ----
const clipboardMonitorEnabled = ref(false)

async function loadClipboardMonitor() {
  try {
    const result = await electronApi.getClipboardMonitor()
    clipboardMonitorEnabled.value = result.success ? Boolean(result.enabled) : false
  } catch { clipboardMonitorEnabled.value = false }
}

async function onClipboardMonitorToggle(value: boolean | string | number) {
  const enabled = Boolean(value)
  try {
    const result = await electronApi.setClipboardMonitor(enabled)
    if (!result.success) throw new Error(result.error || '设置失败')
    clipboardMonitorEnabled.value = Boolean(result.enabled)
    ElMessage.success(enabled ? '剪贴板监听已开启' : '剪贴板监听已关闭')
  } catch (err) {
    clipboardMonitorEnabled.value = !enabled
    ElMessage.error('设置失败: ' + String(err))
  }
}

onMounted(loadClipboardMonitor)

// ---- AliyunDrive advanced toggle ----
const showAliyunAdvanced = ref(false)

// ---- Global shortcuts ----
const globalShortcutsEnabled = ref(false)

async function loadGlobalShortcuts() {
  try {
    const result = await electronApi.getGlobalShortcuts()
    globalShortcutsEnabled.value = result.success ? Boolean(result.enabled) : false
  } catch { globalShortcutsEnabled.value = false }
}

async function onGlobalShortcutsToggle(value: boolean | string | number) {
  const enabled = Boolean(value)
  try {
    const result = await electronApi.setGlobalShortcuts(enabled)
    if (!result.success) throw new Error(result.error || '设置失败')
    globalShortcutsEnabled.value = Boolean(result.enabled)
    ElMessage.success(enabled ? '全局快捷键已启用' : '全局快捷键已禁用')
  } catch (err) {
    globalShortcutsEnabled.value = !enabled
    ElMessage.error('设置失败: ' + String(err))
  }
}

onMounted(loadGlobalShortcuts)

// ---- Search Sources Management ----

function getPlatformLabel(platform: string): string {
  return (PLATFORM_LABELS as Record<string, string>)[platform] || platform
}

const sourceDefaults = { id: '', name: '', platform: 'quark', max_count: 20, weight: 0, status: 1 }
type SourceFields = typeof sourceDefaults

interface SearchSourceItem extends SourceFields {
  type: string
  url: string
  method: string
  params: string | null
  headers: string | null
  field_map: string | null
  html_selectors: string | null
  category?: string
  risk_level?: string
  capabilities?: string
}

const searchSourceDefaults: SearchSourceItem = {
  ...sourceDefaults, type: 'api', url: '', method: 'GET',
  params: null, headers: null, field_map: null, html_selectors: null,
}

const searchSources = useSourceManager({
  label: '搜索源',
  defaults: searchSourceDefaults,
  list: electronApi.searchSourcesList,
  save: source => electronApi.searchSourcesSave({
    ...source, params: source.params || null, headers: source.headers || null, field_map: source.field_map || null,
  }),
  remove: electronApi.searchSourcesDelete,
})

// 测试搜索源
async function onTestSource(row: SearchSourceItem) {
  ElMessage.info('正在测试搜索源...')
  try {
    const result = await electronApi.testSearchSource({ ...row })
    if (result.success) {
      ElMessage.success(`测试成功！找到 ${result.resultCount} 条结果`)
    } else {
      ElMessage.error(`测试失败: ${result.error}`)
    }
  } catch (err) {
    ElMessage.error(`测试失败: ${String(err)}`)
  }
}

// ---- Batch Import ----

const batchImportVisible = ref(false)
const batchImportText = ref('')
const batchImporting = ref(false)

// 从任意文本中提取所有网址
function extractUrls(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  // 1. 先提取 http/https 开头的完整网址
  const httpRegex = /https?:\/\/[a-zA-Z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/g
  const httpMatches = text.match(httpRegex) || []
  for (const url of httpMatches) {
    const cleaned = url.replace(/[.,;:!?。，；：！？）)】}>]+$/, '')
    const key = cleaned.replace(/\/+$/, '')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(cleaned)
    }
  }

  // 2. 再提取纯域名格式（如 xunjiso.com、www.yunso.net）
  const domainRegex = /\b([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(\/[^\s,，]*)?/g
  const domainMatches = text.match(domainRegex) || []
  for (const domain of domainMatches) {
    // 跳过已经是 http 开头的
    if (seen.has(domain) || seen.has('https://' + domain) || seen.has('https://www.' + domain)) continue
    // 跳过常见非域名后缀
    if (/\.(js|ts|vue|css|html|json|png|jpg|gif|svg)$/.test(domain)) continue
    // 补全为 https://www.xxx.com 格式
    const fullUrl = domain.startsWith('www.') ? 'https://' + domain : 'https://www.' + domain
    const key = fullUrl.replace(/\/+$/, '')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(fullUrl)
    }
  }

  return result
}

const batchImportUrls = computed(() => extractUrls(batchImportText.value))

// 从URL提取网站名
function generateName(url: string): string {
  try {
    const hostname = new URL(url).hostname
    return hostname.replace(/^www\./, '').replace(/\.(com|cn|net|org|top|cc|vip|xyz|me)$/, '')
  } catch {
    return url.substring(0, 20)
  }
}

async function onBatchImport() {
  const urls = batchImportUrls.value

  if (urls.length === 0) {
    ElMessage.warning('未识别到网址，请粘贴包含网址的文本')
    return
  }

  batchImporting.value = true
  let successCount = 0
  let failCount = 0

  for (const url of urls) {
    const source = { ...searchSourceDefaults, name: generateName(url), url }
    try {
      const result = await electronApi.searchSourcesSave(source)
      if (result.success) {
        successCount++
      } else {
        failCount++
      }
    } catch {
      failCount++
    }
  }

  batchImporting.value = false
  batchImportVisible.value = false
  batchImportText.value = ''

  if (successCount > 0) {
    ElMessage.success(`成功导入 ${successCount} 个资源站${failCount > 0 ? `，${failCount} 个失败` : ''}`)
    await searchSources.load()
  } else {
    ElMessage.error('导入失败')
  }
}

const tgChannels = useSourceManager({
  label: 'TG频道',
  defaults: { ...sourceDefaults, channel: '' },
  list: electronApi.tgChannelsList,
  save: electronApi.tgChannelsSave,
  remove: electronApi.tgChannelsDelete,
})

const crawlerSources = useSourceManager({
  label: '爬虫源',
  defaults: {
    ...sourceDefaults, url: '',
    // 选择器格式为 tag+class；html_type 0 表示直接提取，1 表示进入详情页。
    html_item: 'div+', html_title: 'h3+', html_url: 'a+', html_url2: 'div+', html_type: 0,
  },
  list: electronApi.crawlerSourcesList,
  save: electronApi.crawlerSourcesSave,
  remove: electronApi.crawlerSourcesDelete,
})

const kkSources = useSourceManager({
  label: 'KK源',
  defaults: { ...sourceDefaults, api_type: 0 },
  list: electronApi.kkSourcesList,
  save: electronApi.kkSourcesSave,
  remove: electronApi.kkSourcesDelete,
})
</script>

<style scoped>
.settings-page { height: 100%; display: flex; flex-direction: column; overflow: hidden; }
.settings-layout { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 24px; flex: 1; min-height: 0; }
.settings-nav { display: flex; flex-direction: column; gap: 4px; padding: 4px 0; }
.settings-nav button { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 0 12px; border: 0; border-radius: 8px; color: var(--pl-text-secondary); background: transparent; cursor: pointer; font: inherit; text-align: left; }
.settings-nav button:hover { color: var(--pl-text); background: var(--pl-hover); }
.settings-nav button.active { color: var(--pl-primary); background: var(--pl-primary-soft); font-weight: 600; }
.settings-nav p { margin: 14px 12px 0; font-size: 12px; line-height: 1.7; color: var(--pl-text-secondary); }
.category-heading { padding: 4px 2px 2px; }
.category-heading h3 { color: var(--pl-text); font-size: 16px; margin: 0 0 5px; }
.category-heading p { color: var(--pl-text-secondary); font-size: 13px; margin: 0; }
.settings-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; margin-bottom: 12px; border: 1px solid var(--pl-border); border-radius: 8px; background: var(--pl-danger-soft); color: var(--pl-danger); }
.save-state { margin-right: auto; font-size: 13px; color: var(--pl-text-secondary); }
.save-state.pending { color: var(--pl-warning); }
.save-state.failed { color: var(--pl-danger); }

.page-header {
  display: flex;
  align-items: center;
  padding: 4px 0 16px;
  flex-shrink: 0;
  margin-bottom: 14px;
}

.header-info { display: flex; align-items: center; gap: 12px; }
.header-icon { width: 42px; height: 42px; border-radius: 12px; background: var(--pl-primary-soft); color: var(--pl-primary); display: flex; align-items: center; justify-content: center; }
.header-info h2 { font-size: 22px; line-height: 1.3; font-weight: 700; color: var(--pl-text); margin: 0 0 3px; }
.header-info p { font-size: 12px; color: var(--pl-text-secondary); margin: 0; }

.settings-sections {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 4px 18px 0;
}

.settings-sections::-webkit-scrollbar { width: 7px; }
.settings-sections::-webkit-scrollbar-track { background: transparent; }
.settings-sections::-webkit-scrollbar-thumb { background: var(--pl-border-strong); border-radius: 8px; }
.settings-sections::-webkit-scrollbar-thumb:hover { background: #b8c5d8; }

.setting-card {
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-card);
  box-shadow: var(--pl-shadow-card);
  overflow: hidden;
  flex-shrink: 0;
}

.setting-header { display: flex; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid var(--pl-border); background: var(--pl-surface); }
.setting-icon { width: 34px; height: 34px; border-radius: 10px; background: var(--pl-primary-soft); color: var(--pl-primary); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.setting-header h3 { font-size: 14px; line-height: 1.35; font-weight: 650; color: var(--pl-text); margin: 0 0 3px; }
.setting-header p { font-size: 12px; line-height: 1.45; color: var(--pl-text-secondary); margin: 0; }
.setting-body { padding: 14px 20px 16px; }

.setting-row { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 13px 0; }
.setting-row + .setting-row { border-top: 1px solid var(--pl-border); }
.setting-label { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.label-text { font-size: 13px; font-weight: 550; color: var(--pl-text); }
.label-hint { font-size: 12px; line-height: 1.55; color: var(--pl-text-secondary); }

.about-info { display: flex; flex-direction: column; gap: 12px; }
.about-intro { display: flex; flex-direction: column; gap: 4px; margin-bottom: 2px; padding: 12px 14px; border: 1px solid var(--pl-border); border-radius: 10px; color: var(--pl-text-secondary); background: var(--pl-surface-subtle); font-size: 12px; line-height: 1.55; }
.about-intro strong { color: var(--pl-primary); font-size: 14px; }
.about-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.about-label { font-size: 13px; color: var(--pl-text-secondary); }
.about-value { font-size: 13px; color: var(--pl-text); font-weight: 550; text-align: right; }
.about-value-wrap { max-width: 68%; line-height: 1.5; }
.about-platforms { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.platform-chip { display: inline-block; padding: 4px 9px; border-radius: 999px; font-size: 12px; font-weight: 550; }
.platform-chip.quark { background: var(--pl-primary-soft); color: var(--pl-primary); }
.platform-chip.baidu { background: var(--pl-success-soft); color: var(--pl-success); }
.platform-chip.uc { background: var(--pl-surface); color: #a56a16; }
.platform-chip.xunlei { background: #f1eaff; color: #7652b8; }

.save-bar { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px; background: var(--pl-surface); border: 1px solid var(--pl-border); border-radius: var(--pl-radius-card); box-shadow: var(--pl-shadow-card); flex-shrink: 0; margin-top: 12px; }

.search-sources-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.form-hint { font-size: 12px; line-height: 1.45; color: var(--pl-text-muted); margin-top: 4px; }
.batch-import-hint { margin-bottom: 12px; }
.batch-import-hint p { font-size: 13px; color: var(--pl-text-secondary); margin: 0 0 4px; }
.batch-import-options { margin-top: 12px; }

:deep(.el-table) { --el-table-border-color: var(--pl-border); --el-table-header-bg-color: var(--pl-surface-subtle); --el-table-row-hover-bg-color: var(--pl-primary-soft); color: var(--pl-text-secondary); border-radius: var(--pl-radius-sm); overflow: hidden; }
:deep(.el-table th.el-table__cell) { color: var(--pl-text-secondary); font-weight: 600; }
:deep(.el-table .el-table__cell) { padding: 9px 0; }
:deep(.el-table__inner-wrapper::before) { display: none; }
:deep(.el-dialog__header) { margin-right: 0; padding: 20px 22px 14px; border-bottom: 1px solid var(--pl-border); }
:deep(.el-dialog__body) { padding: 18px 22px; }
:deep(.el-dialog__footer) { padding: 14px 22px 18px; border-top: 1px solid var(--pl-border); }
:deep(.el-form-item__label) { color: var(--pl-text-secondary); font-size: 12px; }
:deep(.el-input-number) { max-width: 180px; }
.setting-row > :deep(.el-input) { width: min(320px, 48%) !important; }

@media (max-width: 800px) {
  .settings-layout { grid-template-columns: minmax(0, 1fr); gap: 14px; grid-template-rows: auto minmax(0, 1fr); }
  .settings-nav { flex-direction: row; overflow-x: auto; flex-shrink: 0; }
  .settings-nav button { flex: 0 0 auto; min-height: 38px; }
  .settings-nav p { display: none; }
  .page-header { padding: 15px 16px; }
  .setting-header { padding: 14px 16px; }
  .setting-body { padding: 12px 16px 14px; }
  .setting-row { align-items: flex-start; flex-direction: column; gap: 9px; }
  .setting-row > :deep(.el-input), .setting-row > :deep(.el-input-number), .setting-row > :deep(.el-switch) { width: 100% !important; max-width: none; }
  .setting-row > :deep(.el-switch) { width: auto !important; }
  .about-row { align-items: flex-start; flex-direction: column; gap: 5px; }
  .about-value { text-align: left; }
  .about-value-wrap { max-width: none; }
  .about-platforms { justify-content: flex-start; }
}

@media (max-width: 520px) {
  .header-icon { width: 36px; height: 36px; }
  .header-info h2 { font-size: 16px; }
  .search-sources-toolbar :deep(.el-button) { flex: 1 1 auto; }
}
</style>
