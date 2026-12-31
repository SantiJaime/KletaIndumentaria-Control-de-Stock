import { OperationType, Role, type ApiOperation, type FullProduct, type ProductVariant, type User } from '../types'

export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    username: 'admin',
    role: Role.Admin,
    ...overrides,
  }
}

export function makeVariant(overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: 10,
    size: 'M',
    color: 'Negro',
    stock: 5,
    ...overrides,
  }
}

export function makeProduct(overrides: Partial<FullProduct> = {}): FullProduct {
  const variants = overrides.variants ?? [
    makeVariant({ id: 10, size: 'S', color: 'Negro', stock: 3 }),
    makeVariant({ id: 11, size: 'M', color: 'Negro', stock: 0 }),
  ]
  return {
    id: 1,
    barcodes: ['C12345'],
    name: 'Remera Oversize',
    description: 'Algodón peinado',
    buyPrice: 5000,
    sellPrice: 8000,
    imageUrl: null,
    variants,
    totalStock: variants.reduce((sum, v) => sum + v.stock, 0),
    ...overrides,
  }
}

export function makeOperation(overrides: Partial<ApiOperation> = {}): ApiOperation {
  return {
    id: 100,
    createdAt: '2026-06-15T15:00:00.000Z',
    type: OperationType.Venta,
    quantity: 2,
    unitPrice: 8000,
    total: 16000,
    variantId: 10,
    size: 'S',
    color: 'Negro',
    productId: 1,
    barcodes: ['C12345'],
    name: 'Remera Oversize',
    username: 'admin',
    cancelledAt: null,
    cancelledBy: null,
    ...overrides,
  }
}
