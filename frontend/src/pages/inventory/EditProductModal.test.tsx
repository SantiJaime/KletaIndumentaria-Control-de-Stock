import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../context/ToastProvider'
import * as productsApi from '../../helpers/products.queries'
import { makeProduct, makeVariant } from '../../test/factories'
import { EditProductModal } from './EditProductModal'

vi.mock('../../helpers/products.queries', () => ({
  updateProduct: vi.fn(),
  updateVariants: vi.fn(),
  deleteVariant: vi.fn(),
  uploadProductImage: vi.fn(),
  deleteProductImage: vi.fn(),
}))

describe('EditProductModal', () => {
  it('precarga datos, bloquea sellPrice < buyPrice y guarda los cambios válidos del producto', async () => {
    const user = userEvent.setup()
    const product = makeProduct({
      id: 5,
      name: 'Camisa Lino',
      buyPrice: 4000,
      sellPrice: 8000,
      description: 'Original',
    })
    const onChanged = vi.fn()
    vi.mocked(productsApi.updateProduct).mockResolvedValueOnce({ ...product, name: 'Camisa Nueva', sellPrice: 9000 })

    render(
      <ToastProvider>
        <EditProductModal product={product} onClose={vi.fn()} onChanged={onChanged} />
      </ToastProvider>,
    )

    const nameInput = screen.getByLabelText('Nombre del producto') as HTMLInputElement
    expect(nameInput.value).toBe('Camisa Lino')

    const sellInput = screen.getByLabelText(/Precio al vender/i)
    await user.clear(sellInput)
    await user.type(sellInput, '1000')
    await user.click(screen.getByRole('button', { name: /Guardar producto/i }))

    expect(await screen.findByText('El precio de venta no puede ser menor al de compra')).toBeTruthy()
    expect(productsApi.updateProduct).not.toHaveBeenCalled()

    await user.clear(sellInput)
    await user.type(sellInput, '9000')
    await user.clear(nameInput)
    await user.type(nameInput, 'Camisa Nueva')
    await user.click(screen.getByRole('button', { name: /Guardar producto/i }))

    expect(productsApi.updateProduct).toHaveBeenCalledWith(5, {
      barcodes: ['C12345'],
      name: 'Camisa Nueva',
      description: 'Original',
      buyPrice: 4000,
      sellPrice: 9000,
    })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('envía solo las variantes modificadas y bloquea combinaciones duplicadas', async () => {
    const user = userEvent.setup()
    const product = makeProduct({
      id: 5,
      variants: [
        makeVariant({ id: 10, size: 'S', color: 'Negro', stock: 3 }),
        makeVariant({ id: 11, size: 'M', color: 'Negro', stock: 5 }),
      ],
    })
    vi.mocked(productsApi.updateVariants).mockResolvedValueOnce({
      ...product,
      variants: [
        makeVariant({ id: 10, size: 'S', color: 'Negro', stock: 3 }),
        makeVariant({ id: 11, size: 'M', color: 'Negro', stock: 9 }),
      ],
    })

    render(
      <ToastProvider>
        <EditProductModal product={product} onClose={vi.fn()} onChanged={vi.fn()} />
      </ToastProvider>,
    )

    const sizeInputs = screen.getAllByLabelText('Talle')
    const stockInputs = screen.getAllByLabelText('Stock')

    // Duplicar talle/color bloquea el envío
    await user.clear(sizeInputs[1])
    await user.type(sizeInputs[1], 's')
    await user.click(screen.getByRole('button', { name: /Guardar variantes/i }))
    expect(await screen.findByText('Ya hay otra variante con ese talle y color')).toBeTruthy()
    expect(productsApi.updateVariants).not.toHaveBeenCalled()

    // Corregir talle y cambiar solo stock de la segunda variante
    await user.clear(sizeInputs[1])
    await user.type(sizeInputs[1], 'M')
    await user.clear(stockInputs[1])
    await user.type(stockInputs[1], '9')
    await user.click(screen.getByRole('button', { name: /Guardar variantes/i }))

    expect(productsApi.updateVariants).toHaveBeenCalledWith(5, [{ id: 11, size: 'M', color: 'Negro', stock: 9 }])
  })

  it('al eliminar una variante conserva los cambios sin guardar en las restantes', async () => {
    const user = userEvent.setup()
    const product = makeProduct({
      id: 5,
      variants: [
        makeVariant({ id: 10, size: 'S', color: 'Negro', stock: 3 }),
        makeVariant({ id: 11, size: 'M', color: 'Negro', stock: 5 }),
      ],
    })
    vi.mocked(productsApi.deleteVariant).mockResolvedValueOnce({
      ...product,
      variants: [makeVariant({ id: 11, size: 'M', color: 'Negro', stock: 5 })],
    })

    render(
      <ToastProvider>
        <EditProductModal product={product} onClose={vi.fn()} onChanged={vi.fn()} />
      </ToastProvider>,
    )

    const rows = screen.getAllByRole('listitem')
    const secondStock = within(rows[1]).getByLabelText('Stock') as HTMLInputElement
    await user.clear(secondStock)
    await user.type(secondStock, '12')

    await user.click(within(rows[0]).getByRole('button', { name: 'Eliminar variante' }))
    await user.click(within(rows[0]).getByRole('button', { name: 'Confirmar' }))

    expect(productsApi.deleteVariant).toHaveBeenCalledWith(5, 10)
    const remainingStock = (await screen.findByLabelText('Stock')) as HTMLInputElement
    expect(remainingStock.value).toBe('12')
  })
})
