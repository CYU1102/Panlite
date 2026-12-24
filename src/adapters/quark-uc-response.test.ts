import { describe, expect, it } from 'vitest'
import { parseQuarkUcResponse } from './quark-uc-response'

describe('parseQuarkUcResponse', () => {
  const accountUrl = new URL('https://pan.quark.cn/account/info?fr=pc&platform=pc')

  it('accepts Quark account/info responses with string code OK', () => {
    const body = JSON.stringify({ success: true, code: 'OK', message: '', data: { nickname: '飞快的白肩雕' } })
    const result = parseQuarkUcResponse(body, 200, accountUrl, 'GET', 'quark')
    expect(result).toEqual({ success: true, code: 'OK', message: '', data: { nickname: '飞快的白肩雕' } })
  })

  it('accepts numeric 0 and string 0 business codes', () => {
    expect(parseQuarkUcResponse(JSON.stringify({ code: 0, data: {} }), 200, accountUrl, 'GET', 'quark')).toEqual({ code: 0, data: {} })
    expect(parseQuarkUcResponse(JSON.stringify({ code: '0', data: {} }), 200, accountUrl, 'GET', 'uc')).toEqual({ code: '0', data: {} })
  })

  it('rejects real failure codes and success=false responses', () => {
    expect(() => parseQuarkUcResponse(JSON.stringify({ code: 41001, message: '未登录' }), 200, accountUrl, 'GET', 'quark')).toThrow(/code=41001/)
    expect(() => parseQuarkUcResponse(JSON.stringify({ success: false, code: 'OK', message: '登录失效' }), 200, accountUrl, 'GET', 'quark')).toThrow(/登录失效/)
  })
})
