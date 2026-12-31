import { act, renderHook } from '@testing-library/react'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it, vi } from 'vitest'
import * as operationsApi from '../helpers/operations.queries'
import * as productsApi from '../helpers/products.queries'
import { makeOperation, makeProduct } from '../test/factories'
import { OperationType, type FullProduct } from '../types'
import { useProducts } from './useProducts'

vi.mock('../helpers/products.queries', () => ({
  getProductByBarcode: vi.fn(),
  createProduct: vi.fn(),
  uploadProductImage: vi.fn(),
  addVariants: vi.fn(),
  deleteVariant: vi.fn(),
  deleteProduct: vi.fn(),
}))

vi.mock('../helpers/operations.queries', () => ({
  createOperation: vi.fn(),
}))

const axiosStatus = (status: number, message: string) => {
  const config = { headers: {} } as InternalAxiosRequestConfig
  return new AxiosError(message, 'ERR_BAD_REQUEST', config, {}, {
    status,
    statusText: String(status),
    headers: {},
    config,
    data: { message },
  })
}

describe('useProducts', () => {
  it('maneja found, not-found (404) y error (500) en searchByBarcode', async () => {
    const product = makeProduct()
    vi.mocked(productsApi.getProductByBarcode)
      .mockResolvedValueOnce(product)
      .mockRejectedValueOnce(axiosStatus(404, 'No existe'))
      .mockRejectedValueOnce(axiosStatus(500, 'Falla servidor'))

    const { result } = renderHook(() => useProducts())

    await act(async () => {
      expect(await result.current.searchByBarcode('C1')).toEqual({ status: 'found', product })
    })
    expect(result.current.status).toBe('found')

    await act(async () => {
      expect(await result.current.searchByBarcode('C2')).toEqual({ status: 'not-found' })
    })
    expect(result.current.status).toBe('not-found')
    expect(result.current.product).toBeNull()

    await act(async () => {
      expect(await result.current.searchByBarcode('C3')).toEqual({ status: 'error', error: 'Falla servidor' })
    })
    expect(result.current.status).toBe('error')
  })

  it('descarta búsquedas atrasadas (stale) cuando se busca otro código antes de recibir respuesta', async () => {
    let resolveFirst!: (p: FullProduct) => void
    const firstPromise = new Promise<FullProduct>((r) => {
      resolveFirst = r
    })
    const secondProduct = makeProduct({ id: 2, name: 'Segundo' })
    vi.mocked(productsApi.getProductByBarcode)
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce(secondProduct)

    const { result } = renderHook(() => useProducts())

    let p1!: Promise<unknown>
    act(() => {
      p1 = result.current.searchByBarcode('PRIMERO')
    })
    await act(async () => {
      await result.current.searchByBarcode('SEGUNDO')
    })
    await act(async () => {
      resolveFirst(makeProduct({ id: 1, name: 'Primero' }))
      expect(await p1).toEqual({ status: 'stale' })
    })

    expect(result.current.product).toEqual(secondProduct)
  })

  it('conserva el producto creado si falla la subida opcional de foto y expone imageError', async () => {
    const created = makeProduct({ id: 7, name: 'Buzo' })
    vi.mocked(productsApi.createProduct).mockResolvedValueOnce(created)
    vi.mocked(productsApi.uploadProductImage).mockRejectedValueOnce(axiosStatus(502, 'Error Cloudinary'))

    const { result } = renderHook(() => useProducts())
    const file = new File(['img'], 'buzo.jpg', { type: 'image/jpeg' })

    let actionResult!: Awaited<ReturnType<typeof result.current.createProduct>>
    await act(async () => {
      actionResult = await result.current.createProduct(
        { barcodes: [], name: 'Buzo', description: null, buyPrice: 100, sellPrice: 200, variants: [] },
        file,
      )
    })

    expect(actionResult).toEqual({ ok: true, data: { product: created, imageError: 'Error Cloudinary' } })
    expect(result.current.product).toEqual(created)
    expect(result.current.status).toBe('found')
  })

  it('actualiza el producto con registerOperation, addVariants, deleteVariant y lo limpia con deleteProduct', async () => {
    const initial = makeProduct({ id: 1 })
    const afterOp = makeProduct({ id: 1, totalStock: 2 })
    const afterAdd = makeProduct({ id: 1, totalStock: 9 })
    const afterDelVar = makeProduct({ id: 1, totalStock: 4 })
    const op = makeOperation()

    vi.mocked(operationsApi.createOperation).mockResolvedValueOnce({ operation: op, product: afterOp })
    vi.mocked(productsApi.addVariants).mockResolvedValueOnce(afterAdd)
    vi.mocked(productsApi.deleteVariant).mockResolvedValueOnce(afterDelVar)
    vi.mocked(productsApi.deleteProduct).mockResolvedValueOnce(undefined)

    const { result } = renderHook(() => useProducts())
    act(() => {
      result.current.selectProduct(initial)
    })

    await act(async () => {
      const res = await result.current.registerOperation({ variantId: 10, type: OperationType.Venta, quantity: 1 })
      expect(res).toEqual({ ok: true, data: op })
    })
    expect(result.current.product).toEqual(afterOp)

    await act(async () => {
      const res = await result.current.addVariants([{ size: 'L', color: 'Blanco', stock: 7 }])
      expect(res).toEqual({ ok: true, data: afterAdd })
    })
    expect(result.current.product).toEqual(afterAdd)

    await act(async () => {
      const res = await result.current.deleteVariant(10)
      expect(res).toEqual({ ok: true, data: afterDelVar })
    })
    expect(result.current.product).toEqual(afterDelVar)

    await act(async () => {
      const res = await result.current.deleteProduct()
      expect(res).toEqual({ ok: true, data: undefined })
    })
    expect(result.current.product).toBeNull()
    expect(result.current.status).toBe('idle')
  })
})
