import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as productsApi from '../helpers/products.queries'
import { makeProduct } from '../test/factories'
import type { FullProduct } from '../types'
import { InputSource } from './useInputSource'
import { useProductSearch } from './useProductSearch'

vi.mock('../helpers/products.queries', () => ({
  findProductByBarcode: vi.fn(),
  lookupProducts: vi.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('useProductSearch', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('no consulta si el término tiene menos de 2 caracteres', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useProductSearch('a'))

    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(result.current.results).toBeNull()
    expect(result.current.isSearching).toBe(false)
    expect(productsApi.lookupProducts).not.toHaveBeenCalled()
  })

  it('usa debounce de 300 ms para teclado y espera de 80 ms para lector', async () => {
    vi.useFakeTimers()
    const remera = makeProduct({ name: 'Remera' })
    vi.mocked(productsApi.lookupProducts).mockResolvedValueOnce([remera])
    vi.mocked(productsApi.findProductByBarcode).mockResolvedValueOnce(remera)

    const keyboard = renderHook(() => useProductSearch('rem', () => InputSource.Keyboard))
    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(productsApi.lookupProducts).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1)
    })
    expect(productsApi.lookupProducts).toHaveBeenCalledWith('rem', expect.any(AbortSignal))
    expect(keyboard.result.current.results).toEqual([remera])

    const scanner = renderHook(() => useProductSearch('77912345', () => InputSource.Scanner))
    await act(async () => {
      vi.advanceTimersByTime(80)
    })
    expect(productsApi.findProductByBarcode).toHaveBeenCalledWith('77912345', expect.any(AbortSignal))
    expect(scanner.result.current.results).toEqual([remera])
  })

  it('descarta la respuesta vieja si la búsqueda más nueva resuelve primero', async () => {
    vi.useFakeTimers()
    const oldReq = deferred<FullProduct[]>()
    const newReq = deferred<FullProduct[]>()
    const oldProduct = makeProduct({ id: 1, name: 'Viejo' })
    const newProduct = makeProduct({ id: 2, name: 'Nuevo' })

    vi.mocked(productsApi.lookupProducts).mockImplementation((term) =>
      term === 're' ? oldReq.promise : newReq.promise,
    )

    const { result, rerender } = renderHook(({ q }) => useProductSearch(q), {
      initialProps: { q: 're' },
    })

    await act(async () => {
      vi.advanceTimersByTime(300)
    })

    rerender({ q: 'rem' })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })

    // Primero resuelve la más nueva
    await act(async () => {
      newReq.resolve([newProduct])
      await Promise.resolve()
    })
    expect(result.current.results).toEqual([newProduct])

    // Después llega la vieja atrasada: debe ignorarse
    await act(async () => {
      oldReq.resolve([oldProduct])
      await Promise.resolve()
    })
    expect(result.current.results).toEqual([newProduct])
  })

  it('permite volver a consultar con reload()', async () => {
    vi.useFakeTimers()
    const p1 = makeProduct({ id: 1, name: 'Uno' })
    const p2 = makeProduct({ id: 2, name: 'Dos' })
    vi.mocked(productsApi.lookupProducts).mockResolvedValueOnce([p1]).mockResolvedValueOnce([p2])

    const { result } = renderHook(() => useProductSearch('re'))
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect(result.current.results).toEqual([p1])

    act(() => {
      result.current.reload()
    })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect(result.current.results).toEqual([p2])
  })
})
