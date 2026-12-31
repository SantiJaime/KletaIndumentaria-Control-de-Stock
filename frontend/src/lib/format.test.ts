import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatDateTime, formatIsoDate, formatMoney, todayIso, toIsoDate } from './format'

describe('lib/format', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('formatea dinero en estilo es-AR con signo $', () => {
    expect(formatMoney(12500)).toMatch(/^\$12\.500$/)
    expect(formatMoney(0)).toBe('$0')
  })

  it('formatea fecha y hora con ceros a la izquierda', () => {
    expect(formatDateTime(new Date(2026, 0, 5, 8, 3))).toBe('05/01/2026 08:03')
  })

  it('convierte fechas a yyyy-mm-dd y formatea a dd/mm/yyyy', () => {
    expect(toIsoDate(new Date(2026, 5, 9))).toBe('2026-06-09')
    expect(formatIsoDate('2026-06-09')).toBe('09/06/2026')
  })

  it('todayIso respeta fake timers', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 2, 12, 0))
    expect(todayIso()).toBe('2026-11-02')
  })
})
