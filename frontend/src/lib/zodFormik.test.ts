import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { zodValidate } from './zodFormik'

describe('lib/zodFormik', () => {
  const schema = z.object({
    name: z.string().min(1, 'Requerido').min(3, 'Mínimo 3'),
    nested: z.object({
      price: z.number().positive('Mayor a 0'),
    }),
  })

  const validate = zodValidate<{ name: string; nested: { price: number } }>(schema)

  it('devuelve objeto vacío cuando los valores son válidos', () => {
    expect(validate({ name: 'Remera', nested: { price: 100 } })).toEqual({})
  })

  it('devuelve el primer error de cada campo incluyendo rutas anidadas', () => {
    expect(validate({ name: '', nested: { price: -1 } })).toEqual({
      name: 'Requerido',
      nested: { price: 'Mayor a 0' },
    })
  })
})
