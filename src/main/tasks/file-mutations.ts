import { clearSearchCacheByAccount, getCachedParentIdsForFiles, invalidateFilesCacheParents, type DbTask } from '../db'
import { dbTaskToAccount, getAdapter, taskLog, throwIfTaskCancelled, updateOwnedTaskProgress } from '../task-execution'
import { guardTaskAdapterMutations } from '../task-operations'

async function mutateFiles(accountId: string, fileIds: string[], targetParents: string[], perform: () => Promise<void>): Promise<void> {
  const sourceParents = getCachedParentIdsForFiles(accountId, fileIds)
  try {
    await perform()
  } finally {
    invalidateFilesCacheParents(accountId, [...sourceParents, ...targetParents])
    clearSearchCacheByAccount(accountId)
  }
}

export async function runRenameTask(task: DbTask): Promise<void> {
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('Account not found for task')

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  const payload = JSON.parse(task.payload) as {
    items: { fileId: string; path?: string; newName: string }[]
  }

  const total = payload.items.length
  let completed = 0

  await mutateFiles(task.account_id, payload.items.map(item => item.fileId), [], async () => {
    for (const item of payload.items) {
      throwIfTaskCancelled(task)
      const identifier = item.path || item.fileId
      taskLog('info', task.id, task.account_id, task.platform, `Renaming: ${identifier} → ${item.newName}`)
      await adapter.rename(account, identifier, item.newName)
      throwIfTaskCancelled(task)
      completed++
      updateOwnedTaskProgress(task, Math.round((completed / total) * 100))
    }
  })
}

export async function runMoveTask(task: DbTask): Promise<void> {
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('Account not found for task')
  throwIfTaskCancelled(task)

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  const payload = JSON.parse(task.payload) as {
    items: { fileId: string; path?: string }[]
    targetDirId: string
    targetPath?: string
  }

  const identifiers = payload.items.map((item) => item.path || item.fileId)
  taskLog('info', task.id, task.account_id, task.platform, `Moving ${identifiers.length} items to ${payload.targetPath || payload.targetDirId}`)
  await mutateFiles(task.account_id, payload.items.map(item => item.fileId), [payload.targetDirId],
    () => adapter.move(account, identifiers, payload.targetDirId))
  throwIfTaskCancelled(task)
  updateOwnedTaskProgress(task, 100)
}

export async function runDeleteTask(task: DbTask): Promise<void> {
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('Account not found for task')
  throwIfTaskCancelled(task)

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  const payload = JSON.parse(task.payload) as {
    items: { fileId: string; path?: string }[]
  }

  const identifiers = payload.items.map((item) => item.path || item.fileId)
  taskLog('info', task.id, task.account_id, task.platform, `Deleting ${identifiers.length} items`)
  await mutateFiles(task.account_id, payload.items.map(item => item.fileId), [], () => adapter.delete(account, identifiers))
  throwIfTaskCancelled(task)
  updateOwnedTaskProgress(task, 100)
}
