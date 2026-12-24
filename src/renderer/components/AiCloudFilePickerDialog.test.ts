// @vitest-environment jsdom
import { defineComponent } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  listFiles: vi.fn(),
  aiImportCloudFiles: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))
vi.mock('../api/ipc', () => ({ electronApi: api }))
vi.mock('element-plus/es/components/message/index.mjs', () => ({
  ElMessage: { warning: api.warning, error: api.error },
}))
import AiCloudFilePickerDialog from './AiCloudFilePickerDialog.vue'

const Dialog = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: '<section v-if="modelValue"><slot /><slot name="footer" /></section>',
})

let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.resetAllMocks()
  api.listAccounts.mockResolvedValue({
    success: true,
    accounts: [{ id: 'acc-1', platform: 'quark', nickname: '测试夸克', status: 'active' }],
  })
  api.listFiles.mockImplementation(async (_accountId: string, parentId: string) => {
    if (parentId === '0') {
      return {
        success: true,
        files: [
          { id: 'dir-1', name: '论文资料', isDir: true, size: 0 },
          { id: 'f-1', name: '开题报告.docx', isDir: false, size: 10240 },
        ],
      }
    }
    return {
      success: true,
      files: [{ id: 'f-2', name: '参考文献.pdf', isDir: false, size: 20480 }],
    }
  })
  api.aiImportCloudFiles.mockResolvedValue({
    success: true,
    documents: [{ id: 'doc-1' }, { id: 'doc-2' }],
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

async function render(open = true) {
  wrapper = mount(AiCloudFilePickerDialog, {
    props: { modelValue: false },
    global: { stubs: { ElDialog: Dialog } },
  })
  if (open) {
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
  }
  return wrapper
}

describe('AiCloudFilePickerDialog', () => {
  it('shows an empty guide when no cloud accounts are configured', async () => {
    api.listAccounts.mockResolvedValue({ success: true, accounts: [] })
    const view = await render()
    expect(view.text()).toContain('还没有登录网盘账号')
    expect(view.text()).toContain('账号管理')
  })

  it('browses folders, keeps cross-folder selections, and imports selected cloud files', async () => {
    const view = await render()
    expect(api.listFiles).toHaveBeenCalledWith('acc-1', '0', true)

    await view.get('input[aria-label="选择 开题报告.docx"]').setValue(true)
    await view.findAll('.file-row').find(row => row.text().includes('论文资料'))!.trigger('click')
    await flushPromises()
    expect(api.listFiles).toHaveBeenCalledWith('acc-1', 'dir-1', true)

    await view.get('input[aria-label="选择 参考文献.pdf"]').setValue(true)
    expect(view.text()).toContain('已选 2 / 20 个网盘文件')

    const confirmBtn = view.findAll('button').find(btn => btn.text().includes('导入到 AI 工作台'))!
    await confirmBtn.trigger('click')
    await flushPromises()

    expect(api.aiImportCloudFiles).toHaveBeenCalledWith([
      { accountId: 'acc-1', fileId: 'f-1', fileName: '开题报告.docx' },
      { accountId: 'acc-1', fileId: 'f-2', fileName: '参考文献.pdf' },
    ])
    expect(view.emitted('imported')?.[0]).toEqual([{ count: 2, warning: undefined }])
    expect(view.emitted('update:modelValue')?.slice(-1)[0]).toEqual([false])
  })
})
