import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppContext, type AppContextValue } from '../../context/appContext'
import { ToastProvider } from '../../context/ToastProvider'
import * as operationsApi from '../../helpers/operations.queries'
import * as productsApi from '../../helpers/products.queries'
import { makeOperation, makeProduct, makeUser, makeVariant } from '../../test/factories'
import { OperationType, Role, type FullProduct } from '../../types'
import { OperationsPage } from './OperationsPage'

vi.mock('../../helpers/products.queries', () => ({
  getProductByBarcode: vi.fn(),
  findProductByBarcode: vi.fn(),
  lookupProducts: vi.fn(),
  createProduct: vi.fn(),
  uploadProductImage: vi.fn(),
  addBarcode: vi.fn(),
  addVariants: vi.fn(),
  deleteVariant: vi.fn(),
  deleteProduct: vi.fn(),
}))

vi.mock('../../helpers/operations.queries', () => ({
  createOperation: vi.fn(),
}))

const notFoundError = () => {
  const config = { headers: {} } as InternalAxiosRequestConfig
  return new AxiosError('Not Found', 'ERR_BAD_REQUEST', config, {}, {
    status: 404,
    statusText: '404',
    headers: {},
    config,
    data: { message: 'No encontrado' },
  })
}

function renderPage(role: Role) {
  const auth: AppContextValue = {
    user: makeUser({ role }),
    isCheckingSession: false,
    login: async () => undefined,
    logout: async () => undefined,
  }
  return render(
    <AppContext.Provider value={auth}>
      <ToastProvider>
        <OperationsPage />
      </ToastProvider>
    </AppContext.Provider>,
  )
}

describe('OperationsPage', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('permite al admin crear un producto nuevo cuando el código no existe, bloqueando envíos inválidos', async () => {
    const user = userEvent.setup()
    const created = makeProduct({ id: 99, name: 'Buzo Polar', barcodes: ['NEW777'], buyPrice: 1000, sellPrice: 1600 })
    vi.mocked(productsApi.getProductByBarcode).mockRejectedValueOnce(notFoundError())
    vi.mocked(productsApi.createProduct).mockResolvedValueOnce(created)

    renderPage(Role.Admin)

    const input = screen.getByLabelText(/Código de barras o nombre/i)
    await user.type(input, 'NEW777{Enter}')

    const dialog = await screen.findByRole('dialog', { name: /Producto no encontrado/i })
    await user.click(within(dialog).getByRole('button', { name: /Crear producto nuevo/i }))

    // Enviar vacío debe bloquear la llamada a la API y mostrar errores.
    await user.click(screen.getByRole('button', { name: /Cargar producto/i }))
    expect(await screen.findByText('Ingresá el nombre del producto')).toBeTruthy()
    expect(productsApi.createProduct).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Nombre del producto'), 'Buzo Polar')
    await user.type(screen.getByLabelText(/Precio al comprar/i), '1000')
    // Margen sugerido +60% calculado automáticamente.
    expect((screen.getByLabelText(/Precio al vender/i) as HTMLInputElement).value).toBe('1.600')

    await user.click(screen.getByRole('button', { name: /Único/i }))
    await user.click(screen.getByRole('button', { name: /Negro/i }))
    await user.type(screen.getByLabelText('Stock de talle Único, color Negro'), '4')

    await user.click(screen.getByRole('button', { name: /Cargar producto/i }))

    expect(productsApi.createProduct).toHaveBeenCalledWith({
      barcodes: ['NEW777'],
      name: 'Buzo Polar',
      description: null,
      buyPrice: 1000,
      sellPrice: 1600,
      variants: [{ size: 'Único', color: 'Negro', stock: 4 }],
    })
    expect(await screen.findByText('Producto encontrado')).toBeTruthy()
  })

  it('permite vincular un código inexistente a un producto existente y descarta búsquedas atrasadas', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const staleProduct = makeProduct({ id: 1, name: 'Resultado Viejo' })
    const freshProduct = makeProduct({ id: 2, name: 'Remera Negra', barcodes: ['OLD1'] })
    const linkedProduct = { ...freshProduct, barcodes: ['OLD1', 'SCAN99'] }

    let resolveOld!: (list: FullProduct[]) => void
    let resolveNew!: (list: FullProduct[]) => void
    vi.mocked(productsApi.getProductByBarcode).mockRejectedValueOnce(notFoundError())
    vi.mocked(productsApi.lookupProducts).mockImplementation((term) => {
      if (term === 're') return new Promise((r) => (resolveOld = r))
      return new Promise((r) => (resolveNew = r))
    })
    vi.mocked(productsApi.addBarcode).mockResolvedValueOnce(linkedProduct)

    renderPage(Role.Admin)

    await user.type(screen.getByLabelText(/Código de barras o nombre/i), 'SCAN99{Enter}')
    const notFoundDialog = await screen.findByRole('dialog', { name: /Producto no encontrado/i })
    await user.click(within(notFoundDialog).getByRole('button', { name: /Agregar a un producto existente/i }))

    const linkDialog = await screen.findByRole('dialog', { name: /Vincular a un producto/i })
    const searchInput = within(linkDialog).getByRole('searchbox', { name: /Buscar producto/i })

    await user.type(searchInput, 're')
    await act(async () => {
      vi.advanceTimersByTime(300)
    })

    await user.type(searchInput, 'm')
    await act(async () => {
      vi.advanceTimersByTime(300)
    })

    // Primero resuelve la más nueva y luego la vieja
    await act(async () => {
      resolveNew([freshProduct])
      await Promise.resolve()
    })
    expect(await within(linkDialog).findByText('Remera Negra')).toBeTruthy()

    await act(async () => {
      resolveOld([staleProduct])
      await Promise.resolve()
    })
    expect(within(linkDialog).queryByText('Resultado Viejo')).toBeNull()

    await user.click(within(linkDialog).getByRole('button', { name: /Remera Negra/i }))

    const confirmDialog = await screen.findByRole('dialog', { name: /Confirmar vínculo/i })
    await user.click(within(confirmDialog).getByRole('button', { name: /Sí, vincular/i }))

    expect(productsApi.addBarcode).toHaveBeenCalledWith(2, 'SCAN99')
    expect(await screen.findByText('Producto encontrado')).toBeTruthy()
  })

  it('para vendedor oculta el alta de productos, compras y nuevas variantes', async () => {
    const user = userEvent.setup()
    vi.mocked(productsApi.getProductByBarcode).mockRejectedValueOnce(notFoundError())

    renderPage(Role.Vendedor)

    expect(screen.queryByRole('button', { name: /Nuevo producto/i })).toBeNull()
    await user.type(screen.getByLabelText(/Código de barras o nombre/i), 'XYZ999{Enter}')

    expect(await screen.findByText(/No hay ningún producto con el código XYZ999/i)).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('deshabilita variantes sin stock en ventas, las habilita en compras y limpia la selección al volver a venta', async () => {
    const user = userEvent.setup()
    const product = makeProduct({
      variants: [
        makeVariant({ id: 10, size: 'S', color: 'Negro', stock: 3 }),
        makeVariant({ id: 11, size: 'M', color: 'Negro', stock: 0 }),
      ],
    })
    vi.mocked(productsApi.getProductByBarcode).mockResolvedValueOnce(product)
    vi.mocked(operationsApi.createOperation).mockResolvedValueOnce({
      operation: makeOperation({ variantId: 10, type: OperationType.Venta, quantity: 2 }),
      product: { ...product, totalStock: 1 },
    })

    renderPage(Role.Admin)

    await user.type(screen.getByLabelText(/Código de barras o nombre/i), 'C12345{Enter}')
    expect(await screen.findByText('Producto encontrado')).toBeTruthy()

    const outOfStockBtn = screen.getByRole('button', { name: /Talle M, color Negro: 0 unidades/i })
    expect((outOfStockBtn as HTMLButtonElement).disabled).toBe(true)

    // Al cambiar a compra se habilita y se puede elegir
    await user.selectOptions(screen.getByLabelText(/Tipo de operación/i), OperationType.Compra)
    expect((outOfStockBtn as HTMLButtonElement).disabled).toBe(false)
    await user.click(outOfStockBtn)
    expect(outOfStockBtn.getAttribute('aria-pressed')).toBe('true')

    // Al volver a venta se deshabilita y se deselecciona
    await user.selectOptions(screen.getByLabelText(/Tipo de operación/i), OperationType.Venta)
    expect((outOfStockBtn as HTMLButtonElement).disabled).toBe(true)
    expect(outOfStockBtn.getAttribute('aria-pressed')).toBe('false')

    // Elegir variante con stock y registrar venta
    await user.click(screen.getByRole('button', { name: /Talle S, color Negro: 3 unidades/i }))
    const qty = screen.getByLabelText(/Cantidad/i)
    await user.clear(qty)
    await user.type(qty, '2')
    await user.click(screen.getByRole('button', { name: /Generar operación/i }))

    expect(operationsApi.createOperation).toHaveBeenCalledWith({
      variantId: 10,
      type: OperationType.Venta,
      quantity: 2,
    })
  })
})
