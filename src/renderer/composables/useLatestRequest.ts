import { onScopeDispose } from 'vue'

export function useLatestRequest() {
  let version = 0
  const start = () => ++version
  function invalidate() { version++ }
  const isCurrent = (request: number) => request === version

  onScopeDispose(invalidate)
  return { start, invalidate, isCurrent }
}
