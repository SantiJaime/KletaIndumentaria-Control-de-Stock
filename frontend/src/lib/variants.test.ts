import { describe, expect, it } from 'vitest'
import { makeVariant } from '../test/factories'
import { normalizeLabel, sortedSizes, sortSizes, totalStock, uniqueColors, variantKey, variantLabel } from './variants'

describe('lib/variants', () => {
  it('ordena talles de letras (incluidos dobles), luego numéricos y al final otros', () => {
    expect(sortSizes(['Único', '42', 'XL', 'S/M', '36', 'L/XL', 'XS', 'M'])).toEqual([
      'XS',
      'S/M',
      'M',
      'L/XL',
      'XL',
      '36',
      '42',
      'Único',
    ])
  })

  it('calcula talles únicos ordenados, colores únicos en orden de aparición y stock total', () => {
    const variants = [
      makeVariant({ id: 1, size: 'L', color: 'Blanco', stock: 2 }),
      makeVariant({ id: 2, size: 'S', color: 'Negro', stock: 3 }),
      makeVariant({ id: 3, size: 'L', color: 'Negro', stock: 5 }),
    ]

    expect(sortedSizes(variants)).toEqual(['S', 'L'])
    expect(uniqueColors(variants)).toEqual(['Blanco', 'Negro'])
    expect(totalStock(variants)).toBe(10)
    expect(variantLabel(variants[0])).toBe('L / Blanco')
  })

  it('normaliza etiquetas y arma claves únicas sin distinguir mayúsculas ni espacios', () => {
    expect(normalizeLabel('  Negro ')).toBe('negro')
    expect(variantKey(' M ', 'ROJO')).toBe('m|rojo')
  })
})
