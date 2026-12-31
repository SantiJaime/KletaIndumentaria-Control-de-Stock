import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InputSource, useInputSource } from './useInputSource'

describe('useInputSource', () => {
  it('detecta lector de códigos con >= 6 caracteres, uno a uno y <= 50 ms entre teclas', () => {
    const { result } = renderHook(() => useInputSource())
    const code = '77912345'
    for (let i = 1; i <= code.length; i += 1) {
      result.current.track(code.slice(0, i), i * 15)
    }
    expect(result.current.getSource()).toBe(InputSource.Scanner)
  })

  it('clasifica como teclado si es muy lento, corto, pegado o borrado', () => {
    const { result } = renderHook(() => useInputSource())

    // Lento
    const slow = '1234567'
    for (let i = 1; i <= slow.length; i += 1) {
      result.current.track(slow.slice(0, i), i * 120)
    }
    expect(result.current.getSource()).toBe(InputSource.Keyboard)

    // Reset al vaciar y luego pegar todo junto
    result.current.track('', 2000)
    result.current.track('77912345', 2010)
    expect(result.current.getSource()).toBe(InputSource.Keyboard)

    // Borrar un carácter rompe charByChar aunque luego vuelva a ser rápido
    result.current.track('', 2100)
    result.current.track('1', 2110)
    result.current.track('12', 2120)
    result.current.track('1', 2130)
    result.current.track('123456', 2140)
    expect(result.current.getSource()).toBe(InputSource.Keyboard)

    // Demasiado corto
    result.current.track('', 3000)
    for (let i = 1; i <= 5; i += 1) {
      result.current.track('12345'.slice(0, i), 3000 + i * 10)
    }
    expect(result.current.getSource()).toBe(InputSource.Keyboard)
  })
})
