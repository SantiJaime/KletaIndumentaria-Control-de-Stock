import axios, { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, getApiErrorMessage, setSessionExpiredHandler } from './api'

const originalAdapter = api.defaults.adapter

function makeResponse(config: InternalAxiosRequestConfig, status: number, data: unknown): AxiosResponse {
  return {
    data,
    status,
    statusText: String(status),
    headers: {},
    config,
  }
}

function mockServer(
  handler: (config: InternalAxiosRequestConfig) => Promise<{ status: number; data?: unknown }> | { status: number; data?: unknown },
) {
  const adapter: AxiosAdapter = async (config) => {
    const result = await handler(config)
    const response = makeResponse(config, result.status, result.data ?? null)
    if (result.status >= 400) {
      throw new AxiosError(`Request failed with status code ${result.status}`, 'ERR_BAD_RESPONSE', config, {}, response)
    }
    return response
  }
  api.defaults.adapter = adapter
}

describe('lib/api', () => {
  afterEach(() => {
    api.defaults.adapter = originalAdapter
    setSessionExpiredHandler(null)
  })

  it('renueva la sesión una sola vez ante múltiples 401 concurrentes y reintenta todas las requests', async () => {
    let refreshed = false
    let refreshCalls = 0
    const attempts = new Map<string, number>()

    mockServer(async (config) => {
      const url = config.url ?? ''
      if (url === '/auth/refresh') {
        refreshCalls += 1
        await new Promise((r) => setTimeout(r, 10))
        refreshed = true
        return { status: 200, data: { id: 1 } }
      }
      const count = (attempts.get(url) ?? 0) + 1
      attempts.set(url, count)
      if (!refreshed) return { status: 401, data: { message: 'Expirado' } }
      return { status: 200, data: { url, count } }
    })

    const [a, b, c] = await Promise.all([api.get('/products'), api.get('/operations'), api.get('/products/1')])

    expect(refreshCalls).toBe(1)
    expect(a.data).toEqual({ url: '/products', count: 2 })
    expect(b.data).toEqual({ url: '/operations', count: 2 })
    expect(c.data).toEqual({ url: '/products/1', count: 2 })
  })

  it('no entra en bucle si el reintento también devuelve 401', async () => {
    let refreshCalls = 0
    let productCalls = 0

    mockServer((config) => {
      if (config.url === '/auth/refresh') {
        refreshCalls += 1
        return { status: 200, data: {} }
      }
      productCalls += 1
      return { status: 401, data: { message: 'Sigue sin autorizar' } }
    })

    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 401 } })
    expect(refreshCalls).toBe(1)
    expect(productCalls).toBe(2)
  })

  it.each(['/auth/login', '/auth/refresh', '/auth/logout', '/auth/me'])(
    'no intenta renovar la sesión en %s',
    async (endpoint) => {
      let refreshCalls = 0
      mockServer((config) => {
        if (config.method === 'post' && config.url === '/auth/refresh') refreshCalls += 1
        return { status: 401, data: { message: 'No autorizado' } }
      })

      await expect(api.get(endpoint)).rejects.toMatchObject({ response: { status: 401 } })
      expect(refreshCalls).toBe(0)
    },
  )

  it('invoca onSessionExpired cuando falla la renovación de sesión', async () => {
    const expired = vi.fn()
    setSessionExpiredHandler(expired)

    mockServer(() => ({ status: 401, data: { message: 'Expirado' } }))

    await expect(api.get('/products')).rejects.toMatchObject({ response: { status: 401 } })
    expect(expired).toHaveBeenCalledTimes(1)
  })

  describe('getApiErrorMessage', () => {
    it('extrae texto o primer mensaje del array de validación de NestJS', () => {
      const config = { headers: {} } as InternalAxiosRequestConfig
      const single = new AxiosError('err', 'ERR_BAD_REQUEST', config, {}, makeResponse(config, 400, { message: 'Error único' }))
      const list = new AxiosError('err', 'ERR_BAD_REQUEST', config, {}, makeResponse(config, 400, { message: ['Primero', 'Segundo'] }))

      expect(getApiErrorMessage(single)).toBe('Error único')
      expect(getApiErrorMessage(list)).toBe('Primero')
    })

    it('usa fallback ante respuesta HTML no JSON (ej. 502 de proxy) o array vacío', () => {
      const config = { headers: {} } as InternalAxiosRequestConfig
      const html502 = new AxiosError('err', 'ERR_BAD_RESPONSE', config, {}, makeResponse(config, 502, '<html>502 Bad Gateway</html>'))
      const emptyList = new AxiosError('err', 'ERR_BAD_REQUEST', config, {}, makeResponse(config, 400, { message: [] }))

      expect(getApiErrorMessage(html502, 'Fallback')).toBe('Fallback')
      expect(getApiErrorMessage(emptyList, 'Fallback')).toBe('Fallback')
    })

    it('traduce timeout, error de red y errores no-Axios', () => {
      const config = { headers: {} } as InternalAxiosRequestConfig
      const timeout = new AxiosError('timeout', 'ECONNABORTED', config)
      const network = new AxiosError('net', 'ERR_NETWORK', config)

      expect(getApiErrorMessage(timeout)).toBe('El servidor tardó demasiado en responder')
      expect(getApiErrorMessage(network)).toBe('No se pudo conectar con el servidor')
      expect(getApiErrorMessage(new Error('boom'), 'Genérico')).toBe('Genérico')
      expect(axios.isAxiosError(network)).toBe(true)
    })
  })
})
