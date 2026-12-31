import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../context/ToastProvider'
import * as operationsApi from '../helpers/operations.queries'
import { makeOperation } from '../test/factories'
import { OperationType } from '../types'
import { HistoryPage } from './HistoryPage'

vi.mock('../helpers/operations.queries', () => ({
  getOperations: vi.fn(),
  getOperationsTotal: vi.fn(),
  cancelOperation: vi.fn(),
}))

const apiError = (status: number, message: string) => {
  const config = { headers: {} } as InternalAxiosRequestConfig
  return new AxiosError(message, 'ERR_BAD_REQUEST', config, {}, {
    status,
    statusText: String(status),
    headers: {},
    config,
    data: { message },
  })
}

function renderHistory() {
  return render(
    <ToastProvider>
      <HistoryPage />
    </ToastProvider>,
  )
}

describe('HistoryPage', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('valida el rango de fechas y bloquea envíos futuros o invertidos sin llamar a la API', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    renderHistory()

    await user.click(screen.getByRole('button', { name: /Buscar operaciones/i }))
    expect(await screen.findByText('Ingresá la fecha desde')).toBeTruthy()
    expect(operationsApi.getOperations).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Fecha desde'), '2026-06-15')
    await user.type(screen.getByLabelText('Fecha hasta'), '2026-06-14')
    await user.click(screen.getByRole('button', { name: /Buscar operaciones/i }))

    expect(await screen.findByText('La fecha hasta no puede ser anterior a la fecha desde')).toBeTruthy()
    expect(operationsApi.getOperations).not.toHaveBeenCalled()
  })

  it('busca operaciones, abre el modal Calcular monto precargado con las fechas y muestra el total', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    const op = makeOperation({ id: 1, name: 'Buzo Gris', total: 12000 })
    vi.mocked(operationsApi.getOperations).mockResolvedValueOnce({
      data: [op],
      total: 1,
      page: 1,
      pageSize: 50,
      totalPages: 1,
    })
    vi.mocked(operationsApi.getOperationsTotal).mockResolvedValueOnce({
      fromDate: '2026-06-01',
      toDate: '2026-06-15',
      type: OperationType.Venta,
      total: 12000,
      count: 1,
    })

    renderHistory()

    await user.type(screen.getByLabelText('Fecha desde'), '2026-06-01')
    await user.type(screen.getByLabelText('Fecha hasta'), '2026-06-15')
    await user.click(screen.getByRole('button', { name: /Buscar operaciones/i }))

    expect(await screen.findByText('Buzo Gris')).toBeTruthy()
    expect(operationsApi.getOperations).toHaveBeenCalledWith({ fromDate: '2026-06-01', toDate: '2026-06-15' }, 1)

    await user.click(screen.getByRole('button', { name: /Calcular monto de operaciones/i }))
    const dialog = await screen.findByRole('dialog', { name: /Calcular monto de operaciones/i })
    expect((within(dialog).getByLabelText('Fecha desde') as HTMLInputElement).value).toBe('2026-06-01')
    expect((within(dialog).getByLabelText('Fecha hasta') as HTMLInputElement).value).toBe('2026-06-15')

    await user.click(within(dialog).getByRole('button', { name: /Calcular monto/i }))
    expect(operationsApi.getOperationsTotal).toHaveBeenCalledWith({
      fromDate: '2026-06-01',
      toDate: '2026-06-15',
      type: OperationType.Venta,
    })
    expect(await within(dialog).findByText('Total ganado en ventas')).toBeTruthy()
  })

  it('muestra error en el modal de anulación si la API devuelve 409 y recarga al confirmar con éxito', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    const op = makeOperation({ id: 55, name: 'Jean Recto', total: 20000 })
    const cancelledOp = { ...op, cancelledAt: '2026-06-15T16:00:00.000Z', cancelledBy: 'admin' }
    vi.mocked(operationsApi.getOperations)
      .mockResolvedValueOnce({ data: [op], total: 1, page: 1, pageSize: 50, totalPages: 1 })
      .mockResolvedValueOnce({ data: [cancelledOp], total: 1, page: 1, pageSize: 50, totalPages: 1 })
    vi.mocked(operationsApi.cancelOperation)
      .mockRejectedValueOnce(apiError(409, 'Stock insuficiente para anular la compra'))
      .mockResolvedValueOnce(cancelledOp)

    renderHistory()

    await user.type(screen.getByLabelText('Fecha desde'), '2026-06-01')
    await user.type(screen.getByLabelText('Fecha hasta'), '2026-06-15')
    await user.click(screen.getByRole('button', { name: /Buscar operaciones/i }))
    expect(await screen.findByText('Jean Recto')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /Anular/i }))
    const dialog = await screen.findByRole('dialog', { name: /Anular operación/i })

    await user.click(within(dialog).getByRole('button', { name: /Anular operación/i }))
    expect(await within(dialog).findByText('Stock insuficiente para anular la compra')).toBeTruthy()

    // Reintentar con éxito: cierra el modal y recarga el historial.
    await user.click(within(dialog).getByRole('button', { name: /Anular operación/i }))
    expect(await screen.findByText('Anulada')).toBeTruthy()
    expect(operationsApi.getOperations).toHaveBeenCalledTimes(2)
  })
})
