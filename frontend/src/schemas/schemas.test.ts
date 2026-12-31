import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeVariant } from '../test/factories'
import { OperationType } from '../types'
import { barcodeSchema, MAX_BARCODES } from './barcodeSchema'
import { editProductSchema, editVariantsSchema } from './editProductSchema'
import { historyFilterSchema } from './historyFilterSchema'
import { loginSchema } from './loginSchema'
import { createOperationSchema } from './operationSchema'
import { operationsTotalSchema } from './operationsTotalSchema'
import { productSchema, type ProductFormValues } from './productSchema'
import { createVariantMatrixSchema } from './variantMatrixSchema'

const makeProductValues = (overrides: Partial<ProductFormValues> = {}): ProductFormValues => ({
  barcodes: ['C-123!'],
  name: 'Remera',
  description: '  Algodón  ',
  buyPrice: 1000,
  sellPrice: 1600,
  sizes: ['M'],
  colors: ['Negro'],
  stocks: { 'm|negro': 5 },
  ...overrides,
})

describe('Esquemas Zod del frontend', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  describe('barcodeSchema', () => {
    it('limpia caracteres no alfanuméricos y rechaza vacíos', () => {
      expect(barcodeSchema.parse({ barcode: ' C-123 45! ' })).toEqual({ barcode: 'C12345' })
      expect(barcodeSchema.safeParse({ barcode: '---' }).success).toBe(false)
    })
  })

  describe('loginSchema', () => {
    it('valida longitudes mínimas y recorta espacios del usuario', () => {
      expect(loginSchema.parse({ username: '  admin ', password: 'password' })).toEqual({
        username: 'admin',
        password: 'password',
      })
      expect(loginSchema.safeParse({ username: 'ab', password: 'password' }).success).toBe(false)
      expect(loginSchema.safeParse({ username: 'admin', password: '123' }).success).toBe(false)
    })
  })

  describe('productSchema', () => {
    it('transforma descripción vacía a null, limpia códigos y arma variantes', () => {
      const parsed = productSchema.parse(makeProductValues({ description: '   ', barcodes: ['A-1', '!!!', 'B-2'] }))
      expect(parsed.description).toBeNull()
      expect(parsed.barcodes).toEqual(['A1', 'B2'])
      expect(parsed.variants).toEqual([{ size: 'M', color: 'Negro', stock: 5 }])
    })

    it('rechaza sellPrice < buyPrice, precio vacío y más de 20 códigos', () => {
      const lowerSell = productSchema.safeParse(makeProductValues({ buyPrice: 2000, sellPrice: 1500 }))
      expect(lowerSell.success).toBe(false)
      expect(lowerSell.error?.issues[0].path).toEqual(['sellPrice'])

      expect(productSchema.safeParse(makeProductValues({ buyPrice: '' })).success).toBe(false)
      expect(
        productSchema.safeParse(
          makeProductValues({ barcodes: Array.from({ length: MAX_BARCODES + 1 }, (_, i) => `C${i}`) }),
        ).success,
      ).toBe(false)
    })

    it('exige al menos una combinación con stock válido (entero >= 0) incluso si fallan otros campos', () => {
      const emptyMatrix = productSchema.safeParse(makeProductValues({ buyPrice: '', stocks: {} }))
      expect(emptyMatrix.success).toBe(false)
      expect(emptyMatrix.error?.issues.some((i) => i.path[0] === 'stocks')).toBe(true)

      const negativeStock = productSchema.safeParse(makeProductValues({ stocks: { 'm|negro': -1 } }))
      expect(negativeStock.success).toBe(false)
    })
  })

  describe('editProductSchema y editVariantsSchema', () => {
    it('editProductSchema exige sellPrice >= buyPrice', () => {
      expect(
        editProductSchema.safeParse({
          barcodes: [],
          name: 'Buzo',
          description: '',
          buyPrice: 2000,
          sellPrice: 1000,
        }).success,
      ).toBe(false)
    })

    it('editVariantsSchema detecta combinaciones duplicadas sin distinguir mayúsculas', () => {
      const res = editVariantsSchema.safeParse({
        variants: [
          { id: 1, size: 'M', color: 'Negro', stock: 2 },
          { id: 2, size: 'm', color: 'negro', stock: 3 },
        ],
      })
      expect(res.success).toBe(false)
      expect(res.error?.issues[0].path).toEqual(['variants', 1, 'size'])
    })
  })

  describe('createOperationSchema', () => {
    const variants = [makeVariant({ id: 1, stock: 3 }), makeVariant({ id: 2, stock: 0 })]
    const schema = createOperationSchema(variants)

    it('impide vender más del stock disponible pero permite comprar cualquier cantidad', () => {
      expect(schema.safeParse({ variantId: 1, type: OperationType.Venta, quantity: 4 }).success).toBe(false)
      expect(schema.safeParse({ variantId: 1, type: OperationType.Venta, quantity: 3 }).success).toBe(true)
      expect(schema.safeParse({ variantId: 2, type: OperationType.Compra, quantity: 10 }).success).toBe(true)
    })

    it('rechaza variante inexistente o cantidad no entera', () => {
      expect(schema.safeParse({ variantId: 99, type: OperationType.Venta, quantity: 1 }).success).toBe(false)
      expect(schema.safeParse({ variantId: 1, type: OperationType.Venta, quantity: 1.5 }).success).toBe(false)
    })
  })

  describe('createVariantMatrixSchema', () => {
    it('ignora combinaciones ya existentes y permite crear con stock 0', () => {
      const schema = createVariantMatrixSchema([makeVariant({ size: 'M', color: 'Negro', stock: 5 })])
      const result = schema.parse({
        sizes: ['M', 'L'],
        colors: ['Negro'],
        stocks: { 'm|negro': 99, 'l|negro': 0 },
      })
      expect(result).toEqual([{ size: 'L', color: 'Negro', stock: 0 }])
    })
  })

  describe('historyFilterSchema y operationsTotalSchema', () => {
    it('valida fechas futuras, rango invertido y longitud de term', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 5, 15, 12, 0))

      expect(historyFilterSchema.safeParse({ fromDate: '2026-06-14', toDate: '2026-06-15', term: '' }).success).toBe(true)
      expect(historyFilterSchema.safeParse({ fromDate: '2026-06-16', toDate: '2026-06-16', term: '' }).success).toBe(false)
      expect(historyFilterSchema.safeParse({ fromDate: '2026-06-15', toDate: '2026-06-14', term: '' }).success).toBe(false)
      expect(historyFilterSchema.safeParse({ fromDate: '2026-06-14', toDate: '2026-06-15', term: 'a' }).success).toBe(false)

      expect(
        operationsTotalSchema.safeParse({ from: '2026-06-15', to: '2026-06-14', type: OperationType.Venta }).success,
      ).toBe(false)
      expect(
        operationsTotalSchema.safeParse({ from: '2026-06-16', to: '2026-06-16', type: OperationType.Compra }).success,
      ).toBe(false)
    })
  })
})
