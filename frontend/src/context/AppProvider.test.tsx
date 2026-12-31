import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as authApi from '../helpers/auth.queries'
import { setSessionExpiredHandler } from '../lib/api'
import { makeUser } from '../test/factories'
import { Role } from '../types'
import { useApp } from './appContext'
import { AppProvider } from './AppProvider'

vi.mock('../helpers/auth.queries', () => ({
  getMe: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
}))

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    setSessionExpiredHandler: vi.fn(actual.setSessionExpiredHandler),
  }
})

const wrapper = ({ children }: { children: ReactNode }) => <AppProvider>{children}</AppProvider>

describe('AppProvider', () => {
  let expiredHandler: (() => void) | null = null

  beforeEach(() => {
    expiredHandler = null
    vi.mocked(setSessionExpiredHandler).mockImplementation((handler) => {
      expiredHandler = handler
    })
  })

  it('hidrata la sesión con getMe y finaliza isCheckingSession', async () => {
    const admin = makeUser({ username: 'martina', role: Role.Admin })
    vi.mocked(authApi.getMe).mockResolvedValueOnce(admin)

    const { result } = renderHook(() => useApp(), { wrapper })
    expect(result.current.isCheckingSession).toBe(true)

    await waitFor(() => expect(result.current.isCheckingSession).toBe(false))
    expect(result.current.user).toEqual(admin)
  })

  it('deja user en null cuando getMe falla', async () => {
    vi.mocked(authApi.getMe).mockRejectedValueOnce(new Error('401'))

    const { result } = renderHook(() => useApp(), { wrapper })
    await waitFor(() => expect(result.current.isCheckingSession).toBe(false))
    expect(result.current.user).toBeNull()
  })

  it('limpia el usuario al cerrar sesión (incluso si falla la API) y no filtra estado al volver a iniciar sesión', async () => {
    const first = makeUser({ id: 1, username: 'admin1', role: Role.Admin })
    const second = makeUser({ id: 2, username: 'vendedor2', role: Role.Vendedor })
    vi.mocked(authApi.getMe).mockResolvedValueOnce(first)
    vi.mocked(authApi.logout).mockRejectedValueOnce(new Error('network'))
    vi.mocked(authApi.login).mockResolvedValueOnce(second)

    const { result } = renderHook(() => useApp(), { wrapper })
    await waitFor(() => expect(result.current.user).toEqual(first))

    await act(async () => {
      await result.current.logout()
    })
    expect(result.current.user).toBeNull()

    await act(async () => {
      await result.current.login({ username: 'vendedor2', password: 'secret' })
    })
    expect(result.current.user).toEqual(second)
  })

  it('limpia user cuando el interceptor dispara onSessionExpired', async () => {
    vi.mocked(authApi.getMe).mockResolvedValueOnce(makeUser())

    const { result } = renderHook(() => useApp(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    act(() => {
      expiredHandler?.()
    })
    expect(result.current.user).toBeNull()
  })
})
