export const REQUEST_SETTING_LIMITS = {
  quarkPageSize: [20, 500],
  baiduPageSize: [20, 1000],
  requestDelayMs: [0, 5000],
} as const

export type RequestSettings = Record<keyof typeof REQUEST_SETTING_LIMITS, number>

export const DEFAULT_REQUEST_SETTINGS: Readonly<RequestSettings> = Object.freeze({
  quarkPageSize: 200,
  baiduPageSize: 100,
  requestDelayMs: 300,
})
