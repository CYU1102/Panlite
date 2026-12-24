import { isTargetInsideSelectedDirectory, selectCloudTransferMode } from '../../shared/cloud-transfer'
import type { CloudTransferTaskPayload } from '../../shared/types'
import { getAccountById, type DbTask } from '../db'
import { dbRowToAccount, getAdapter, taskLog, type TaskRunOutcome } from '../task-execution'
import { guardTaskAdapterMutations } from '../task-operations'
import { runNativeCloudCopyTask } from './cloud-transfer-native'
import { runSharedCloudTransferTask } from './cloud-transfer-shared'
import { runStagedCloudTransferTask } from './cloud-transfer-staged'

export async function runCloudTransferTask(task: DbTask): Promise<TaskRunOutcome> {
  const payload: CloudTransferTaskPayload = JSON.parse(task.payload)
  const sourceRow = getAccountById(payload.sourceAccountId)
  const targetRow = getAccountById(payload.targetAccountId)
  if (!sourceRow || !targetRow) throw new Error('源账号或目标账号不存在')
  const sourceAccount = dbRowToAccount(sourceRow)
  const targetAccount = dbRowToAccount(targetRow)
  if (sourceAccount.id === targetAccount.id
    && isTargetInsideSelectedDirectory(payload.files, payload.targetAncestorIds || [])) {
    throw new Error('不能把文件夹迁移到自身或其子目录')
  }
  const sourceAdapter = guardTaskAdapterMutations(getAdapter(sourceAccount.platform))
  const targetAdapter = guardTaskAdapterMutations(getAdapter(targetAccount.platform))
  const mode = selectCloudTransferMode({
    sameAccount: sourceAccount.id === targetAccount.id,
    samePlatform: sourceAccount.platform === targetAccount.platform,
    conflictPolicy: payload.conflictPolicy,
    canNativeCopy: !!sourceAdapter.copy,
    canSharedTransfer: !!sourceAdapter.createShare && !!targetAdapter.saveSharedFiles,
  })

  if (mode === 'native_copy') {
    taskLog('info', task.id, task.account_id, task.platform, '迁移模式: 原生云端复制')
    return runNativeCloudCopyTask(task, payload, sourceAccount, sourceAdapter)
  }
  if (mode === 'shared_transfer') {
    taskLog('info', task.id, task.account_id, task.platform, '迁移模式: 云端分享转存')
    return runSharedCloudTransferTask(task, payload, sourceAccount, targetAccount, sourceAdapter, targetAdapter)
  }
  taskLog('info', task.id, task.account_id, task.platform, '迁移模式: 下载后上传')
  return runStagedCloudTransferTask(task, payload, sourceAccount, targetAccount, sourceAdapter, targetAdapter)
}
