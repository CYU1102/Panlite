import { ref } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import type { SimpleResult } from '../api/ipc'

export function useBatchSubmission(label: string) {
  const submitting = ref(false)

  async function submit<T>(
    prepare: () => T[] | Promise<T[]>,
    enqueue: (batch: T) => Promise<SimpleResult>,
    describe?: (queued: T[]) => string,
  ): Promise<T[]> {
    const queued: T[] = []
    if (submitting.value) return queued
    submitting.value = true
    try {
      const batches = await prepare()
      if (!batches.length) return queued
      let firstError: string | undefined
      for (const batch of batches) {
        try {
          const result = await enqueue(batch)
          if (result.success) queued.push(batch)
          else firstError ??= result.error || '未能加入任务队列'
        } catch (error) {
          firstError ??= String(error)
        }
      }

      const failed = batches.length - queued.length
      if (!queued.length) {
        ElMessage.error(`创建${label}任务失败（${failed} 个）：${firstError}`)
      } else {
        const accepted = `已创建 ${queued.length} 个${label}任务${describe?.(queued) ?? ''}`
        if (failed) ElMessage.warning(`${accepted}，${failed} 个失败：${firstError}。请在任务日志中查看进度`)
        else ElMessage.success(`${accepted}，请在任务日志中查看进度`)
      }
      return queued
    } catch (error) {
      ElMessage.error(`创建${label}任务失败：${String(error)}`)
      return queued
    } finally {
      submitting.value = false
    }
  }

  return { submitting, submit }
}
