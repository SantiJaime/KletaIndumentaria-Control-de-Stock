import { Prisma } from '../../src/generated/prisma/client.js';
import { OperationType, Role } from '../../src/generated/prisma/enums.js';
import { productInclude } from '../../src/products/dto/product-response.dto.js';
import { operationInclude } from '../../src/operations/dto/operation-response.dto.js';
import { getPrisma } from '../setup/test-context.js';

export const MISSING_ID = 999_999;

let factorySeq = 0;

function nextSeq() {
  factorySeq += 1;
  return factorySeq;
}

export function createProductBody(overrides: Record<string, unknown> = {}) {
  const seq = nextSeq();
  return {
    name: `Remera Test ${seq}`,
    description: 'Prenda de prueba',
    buyPrice: 1000,
    sellPrice: 2000,
    barcodes: [`COD${seq}`],
    variants: [{ size: 'M', color: 'Negro', stock: 10 }],
    ...overrides,
  };
}

export function createVariantsBody(overrides: Record<string, unknown> = {}) {
  return {
    variants: [{ size: 'L', color: 'Blanco', stock: 5 }],
    ...overrides,
  };
}

export function createOperationBody(
  variantId: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    variantId,
    type: OperationType.venta,
    quantity: 1,
    ...overrides,
  };
}

export function createUserBody(overrides: Record<string, unknown> = {}) {
  const seq = nextSeq();
  return {
    username: `usuario_${seq}`,
    password: 'password123',
    role: Role.vendedor,
    ...overrides,
  };
}

export interface SeedProductOptions {
  name?: string;
  description?: string | null;
  imageUrl?: string | null;
  buyPrice?: number;
  sellPrice?: number;
  barcodes?: string[];
  variants?: Array<{ size: string; color: string; stock: number }>;
  deletedAt?: Date | null;
}

export async function seedProduct(overrides: SeedProductOptions = {}) {
  const seq = nextSeq();
  const barcodes = overrides.barcodes ?? [`BC${seq}`];
  const variants = overrides.variants ?? [
    { size: 'M', color: 'Negro', stock: 10 },
  ];

  return getPrisma().product.create({
    data: {
      name: overrides.name ?? `Producto ${seq}`,
      description:
        overrides.description === undefined ? null : overrides.description,
      imageUrl: overrides.imageUrl ?? null,
      buyPrice: new Prisma.Decimal(overrides.buyPrice ?? 1000),
      sellPrice: new Prisma.Decimal(overrides.sellPrice ?? 2500),
      deletedAt: overrides.deletedAt ?? null,
      barcodes: {
        create: barcodes.map((code) => ({ code })),
      },
      variants: {
        create: variants,
      },
    },
    include: productInclude,
  });
}

export interface SeedOperationOptions {
  variantId: number;
  type?: OperationType;
  quantity?: number;
  unitPrice?: number;
  total?: number;
  createdAt?: Date;
  userId?: number | null;
  cancelledAt?: Date | null;
  cancelledById?: number | null;
}

export async function seedOperation(options: SeedOperationOptions) {
  const quantity = options.quantity ?? 1;
  const unitPrice = options.unitPrice ?? 2500;
  const total = options.total ?? unitPrice * quantity;

  return getPrisma().operation.create({
    data: {
      variantId: options.variantId,
      type: options.type ?? OperationType.venta,
      quantity,
      unitPrice: new Prisma.Decimal(unitPrice),
      total: new Prisma.Decimal(total),
      createdAt: options.createdAt ?? new Date(),
      userId: options.userId ?? null,
      cancelledAt: options.cancelledAt ?? null,
      cancelledById: options.cancelledById ?? null,
    },
    include: operationInclude,
  });
}

export async function seedSession(
  userId: number,
  overrides: { expiresAt?: Date } = {},
) {
  return getPrisma().authSession.create({
    data: {
      userId,
      expiresAt:
        overrides.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
}
