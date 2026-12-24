/** 判断是否为普通 JSON 对象（保留 File、Blob、Date、RegExp、TypedArray、函数等特殊实例）。 */
function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** 递归将 Vue 响应式代理等对象转为可通过 Electron structuredClone 的纯数据。 */
export function plainIpcData<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value) as T
  if (Array.isArray(value)) {
    const out: unknown[] = []
    seen.set(value, out)
    for (const item of value) out.push(plainIpcData(item, seen))
    return out as T
  }
  if (!isPlainObject(value)) return value
  const out: Record<string, unknown> = {}
  seen.set(value, out)
  for (const [key, item] of Object.entries(value)) {
    out[key] = plainIpcData(item, seen)
  }
  return out as T
}
