import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppContext, type AppContextValue } from '../context/appContext'
import { makeUser } from '../test/factories'
import { Role } from '../types'
import { ProtectedRoute } from './ProtectedRoute'

function LoginSpy() {
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? 'none'
  return <p>Login page (from: {from})</p>
}

function renderWithAuth(context: Partial<AppContextValue>, initialEntry: string, roles?: Role[]) {
  const value: AppContextValue = {
    user: null,
    isCheckingSession: false,
    login: async () => undefined,
    logout: async () => undefined,
    ...context,
  }
  return render(
    <AppContext.Provider value={value}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/login" element={<LoginSpy />} />
          <Route path="/operaciones" element={<p>Pantalla operaciones</p>} />
          <Route element={<ProtectedRoute roles={roles} />}>
            <Route path="/historial" element={<p>Pantalla historial</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AppContext.Provider>,
  )
}

describe('ProtectedRoute', () => {
  it('muestra spinner mientras verifica la sesión', () => {
    renderWithAuth({ isCheckingSession: true }, '/historial')
    expect(screen.getByText('Verificando sesión…')).toBeTruthy()
  })

  it('redirige a /login guardando la ruta de origen si no hay sesión', () => {
    renderWithAuth({ user: null }, '/historial')
    expect(screen.getByText('Login page (from: /historial)')).toBeTruthy()
  })

  it('redirige a /operaciones cuando el usuario no tiene el rol requerido', () => {
    renderWithAuth({ user: makeUser({ role: Role.Vendedor }) }, '/historial', [Role.Admin])
    expect(screen.getByText('Pantalla operaciones')).toBeTruthy()
  })

  it('renderiza la ruta protegida cuando el usuario cumple el rol', () => {
    renderWithAuth({ user: makeUser({ role: Role.Admin }) }, '/historial', [Role.Admin])
    expect(screen.getByText('Pantalla historial')).toBeTruthy()
  })
})
