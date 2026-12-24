export const qrApps = { quark: '夸克', uc: 'UC 浏览器', baidu: '百度网盘', xunlei: '迅雷' } as const
export type QrPlatform = keyof typeof qrApps

export type QrFailure = { status: 'failed' | 'expired' | 'denied'; error: string }
export type QrStart = { status: 'ready'; sessionId: string; qrCode: string; expiresIn: number; interval: number } | QrFailure
export type QrProgress = { status: 'pending'; interval: number } | { status: 'saved'; nickname: string } | QrFailure
