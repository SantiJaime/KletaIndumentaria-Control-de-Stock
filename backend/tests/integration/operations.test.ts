import { describe, expect, it, vi } from 'vitest';
import { OperationType, Role } from '../../src/generated/prisma/enums.js';
import { loginAs } from '../helpers/auth.js';
import {
  createOperationBody,
  MISSING_ID,
  seedOperation,
  seedProduct,
} from '../helpers/factories.js';
import { getPrisma } from '../setup/test-context.js';

describe('Operaciones (/api/operations)', () => {
  describe('POST /api/operations', () => {
    it('registra una venta por admin, descuenta stock, calcula el total en servidor y guarda el usuario', async () => {
      const { agent, user } = await loginAs(Role.admin, { username: 'jefe' });
      const product = await seedProduct({
        buyPrice: 1200,
        sellPrice: 3000.5,
        variants: [{ size: 'M', color: 'Negro', stock: 10 }],
      });
      const variantId = product.variants[0].id;

      const res = await agent.post('/api/operations').send(
        createOperationBody(variantId, {
          type: OperationType.venta,
          quantity: 3,
        }),
      );

      expect(res.status).toBe(201);
      expect(res.body.operation).toMatchObject({
        type: OperationType.venta,
        quantity: 3,
        unitPrice: 3000.5,
        total: 9001.5,
        variantId,
        productId: product.id,
        username: user.username,
        cancelledAt: null,
        cancelledBy: null,
      });
      expect(res.body.product.buyPrice).toBe(1200);
      expect(res.body.product.totalStock).toBe(7);

      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: variantId },
      });
      expect(dbVariant.stock).toBe(7);

      const dbOp = await getPrisma().operation.findUniqueOrThrow({
        where: { id: res.body.operation.id },
      });
      expect(dbOp.userId).toBe(user.id);
      expect(dbOp.total.toNumber()).toBe(9001.5);
    });

    it('permite venta al vendedor sin exponer buyPrice y le rechaza compras con 403', async () => {
      const { agent } = await loginAs(Role.vendedor);
      const product = await seedProduct({
        buyPrice: 900,
        sellPrice: 2000,
        variants: [{ size: 'S', color: 'Rojo', stock: 5 }],
      });
      const variantId = product.variants[0].id;

      const saleRes = await agent.post('/api/operations').send(
        createOperationBody(variantId, {
          type: OperationType.venta,
          quantity: 2,
        }),
      );
      expect(saleRes.status).toBe(201);
      expect(saleRes.body.product).not.toHaveProperty('buyPrice');
      expect(saleRes.body.product.totalStock).toBe(3);

      const purchaseRes = await agent.post('/api/operations').send(
        createOperationBody(variantId, {
          type: OperationType.compra,
          quantity: 2,
        }),
      );
      expect(purchaseRes.status).toBe(403);
    });

    it('registra una compra por admin, incrementa stock y usa buyPrice', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        buyPrice: 1500,
        sellPrice: 3000,
        variants: [{ size: 'L', color: 'Azul', stock: 2 }],
      });
      const variantId = product.variants[0].id;

      const res = await agent.post('/api/operations').send(
        createOperationBody(variantId, {
          type: OperationType.compra,
          quantity: 4,
        }),
      );

      expect(res.status).toBe(201);
      expect(res.body.operation.unitPrice).toBe(1500);
      expect(res.body.operation.total).toBe(6000);
      expect(res.body.product.totalStock).toBe(6);
    });

    it('mantiene inmutable el precio histórico si luego cambia el precio del producto', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({ buyPrice: 1000, sellPrice: 2000 });
      const variantId = product.variants[0].id;

      const opRes = await agent
        .post('/api/operations')
        .send(createOperationBody(variantId, { quantity: 2 }));
      expect(opRes.status).toBe(201);

      const patchRes = await agent
        .patch(`/api/products/${product.id}`)
        .send({ sellPrice: 5000 });
      expect(patchRes.status).toBe(200);

      const dbOp = await getPrisma().operation.findUniqueOrThrow({
        where: { id: opRes.body.operation.id },
      });
      expect(dbOp.unitPrice.toNumber()).toBe(2000);
      expect(dbOp.total.toNumber()).toBe(4000);
    });

    it('responde 409 ante stock insuficiente sin alterar la DB ni crear operación', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 2 }],
      });
      const variantId = product.variants[0].id;

      const res = await agent
        .post('/api/operations')
        .send(createOperationBody(variantId, { quantity: 3 }));

      expect(res.status).toBe(409);
      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: variantId },
      });
      expect(dbVariant.stock).toBe(2);
      expect(await getPrisma().operation.count()).toBe(0);
    });

    it('responde 404 para variante inexistente o de un producto eliminado', async () => {
      const { agent } = await loginAs(Role.admin);
      const deletedProduct = await seedProduct({ deletedAt: new Date() });

      const missing = await agent
        .post('/api/operations')
        .send(createOperationBody(MISSING_ID));
      expect(missing.status).toBe(404);

      const deleted = await agent
        .post('/api/operations')
        .send(createOperationBody(deletedProduct.variants[0].id));
      expect(deleted.status).toBe(404);
    });

    it.each([
      { label: 'cantidad 0', payload: { quantity: 0 } },
      { label: 'cantidad decimal', payload: { quantity: 1.5 } },
      { label: 'cantidad negativa', payload: { quantity: -2 } },
      { label: 'tipo inválido', payload: { type: 'canje' } },
      { label: 'campo extra prohibido', payload: { total: 1 } },
    ])('responde 400 ante $label', async ({ payload }) => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct();

      const res = await agent
        .post('/api/operations')
        .send(createOperationBody(product.variants[0].id, payload));

      expect(res.status).toBe(400);
    });
  });

  describe('Concurrencia y atomicidad transaccional', () => {
    it('impide vender más del stock disponible con dos ventas simultáneas (Promise.all)', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 5 }],
      });
      const variantId = product.variants[0].id;

      const [r1, r2] = await Promise.all([
        agent
          .post('/api/operations')
          .send(createOperationBody(variantId, { quantity: 4 })),
        agent
          .post('/api/operations')
          .send(createOperationBody(variantId, { quantity: 4 })),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: variantId },
      });
      expect(dbVariant.stock).toBe(1);
      expect(await getPrisma().operation.count()).toBe(1);
    });

    it('impide revertir el stock dos veces con dos anulaciones simultáneas', async () => {
      const { agent, user } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 3 }],
      });
      const op = await seedOperation({
        variantId: product.variants[0].id,
        type: OperationType.venta,
        quantity: 2,
        userId: user.id,
      });

      const [r1, r2] = await Promise.all([
        agent.post(`/api/operations/${op.id}/cancel`),
        agent.post(`/api/operations/${op.id}/cancel`),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: product.variants[0].id },
      });
      expect(dbVariant.stock).toBe(5);
    });

    it('hace rollback del stock si falla el insert de la operación dentro de la transacción', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 10 }],
      });
      const variantId = product.variants[0].id;

      const prisma = getPrisma();
      const origTx = prisma.$transaction.bind(prisma);
      vi.spyOn(prisma, '$transaction').mockImplementationOnce(((arg: unknown) => {
        if (typeof arg !== 'function') return origTx(arg as never);
        return origTx(async (tx) => {
          const wrappedTx = new Proxy(tx, {
            get(target, prop, receiver) {
              if (prop === 'operation') {
                return {
                  ...target.operation,
                  create: vi.fn().mockRejectedValueOnce(new Error('boom')),
                };
              }
              return Reflect.get(target, prop, receiver);
            },
          });
          return (arg as (t: typeof tx) => Promise<unknown>)(wrappedTx);
        });
      }) as typeof prisma.$transaction);

      const res = await agent
        .post('/api/operations')
        .send(createOperationBody(variantId, { quantity: 4 }));

      expect(res.status).toBe(500);
      const dbVariant = await prisma.productVariant.findUniqueOrThrow({
        where: { id: variantId },
      });
      expect(dbVariant.stock).toBe(10);
      expect(await prisma.operation.count()).toBe(0);
    });

    it('hace rollback de cancelledAt si falla la actualización de stock al anular', async () => {
      const { agent, user } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 5 }],
      });
      const op = await seedOperation({
        variantId: product.variants[0].id,
        type: OperationType.venta,
        quantity: 2,
        userId: user.id,
      });

      const prisma = getPrisma();
      const origTx = prisma.$transaction.bind(prisma);
      vi.spyOn(prisma, '$transaction').mockImplementationOnce(((arg: unknown) => {
        if (typeof arg !== 'function') return origTx(arg as never);
        return origTx(async (tx) => {
          const wrappedTx = new Proxy(tx, {
            get(target, prop, receiver) {
              if (prop === 'productVariant') {
                return {
                  ...target.productVariant,
                  update: vi.fn().mockRejectedValueOnce(new Error('boom')),
                };
              }
              return Reflect.get(target, prop, receiver);
            },
          });
          return (arg as (t: typeof tx) => Promise<unknown>)(wrappedTx);
        });
      }) as typeof prisma.$transaction);

      const res = await agent.post(`/api/operations/${op.id}/cancel`);

      expect(res.status).toBe(500);
      const dbOp = await prisma.operation.findUniqueOrThrow({
        where: { id: op.id },
      });
      expect(dbOp.cancelledAt).toBeNull();
      expect(dbOp.cancelledById).toBeNull();
    });
  });

  describe('POST /api/operations/:id/cancel', () => {
    it('anula una venta, registra quién/cuándo y devuelve el stock', async () => {
      const { agent, user } = await loginAs(Role.admin, { username: 'anulador' });
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 4 }],
      });
      const op = await seedOperation({
        variantId: product.variants[0].id,
        type: OperationType.venta,
        quantity: 3,
        userId: user.id,
      });

      const res = await agent.post(`/api/operations/${op.id}/cancel`);

      expect(res.status).toBe(200);
      expect(res.body.cancelledAt).toBeTruthy();
      expect(res.body.cancelledBy).toBe('anulador');

      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: product.variants[0].id },
      });
      expect(dbVariant.stock).toBe(7);
    });

    it('anula una compra quitando el stock correspondiente', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 5 }],
      });
      const op = await seedOperation({
        variantId: product.variants[0].id,
        type: OperationType.compra,
        quantity: 4,
      });

      const res = await agent.post(`/api/operations/${op.id}/cancel`);

      expect(res.status).toBe(200);
      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: product.variants[0].id },
      });
      expect(dbVariant.stock).toBe(1);
    });

    it('responde 409 y hace rollback al anular una compra si el stock actual no alcanza', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 2 }],
      });
      const op = await seedOperation({
        variantId: product.variants[0].id,
        type: OperationType.compra,
        quantity: 5,
      });

      const res = await agent.post(`/api/operations/${op.id}/cancel`);

      expect(res.status).toBe(409);
      const dbOp = await getPrisma().operation.findUniqueOrThrow({
        where: { id: op.id },
      });
      expect(dbOp.cancelledAt).toBeNull();
      const dbVariant = await getPrisma().productVariant.findUniqueOrThrow({
        where: { id: product.variants[0].id },
      });
      expect(dbVariant.stock).toBe(2);
    });

    it('responde 409 si ya estaba anulada y 404 si no existe', async () => {
      const { agent, user } = await loginAs(Role.admin);
      const product = await seedProduct();
      const op = await seedOperation({
        variantId: product.variants[0].id,
        cancelledAt: new Date(),
        cancelledById: user.id,
      });

      expect((await agent.post(`/api/operations/${op.id}/cancel`)).status).toBe(
        409,
      );
      expect(
        (await agent.post(`/api/operations/${MISSING_ID}/cancel`)).status,
      ).toBe(404);
    });
  });

  describe('GET /api/operations y GET /api/operations/total', () => {
    it('interpreta los límites del día en horario de Argentina (UTC-3)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-06-20T15:00:00Z'));

      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct();
      const variantId = product.variants[0].id;

      // 2026-06-15T02:59:59Z = 2026-06-14 23:59:59 ART
      const opJun14 = await seedOperation({
        variantId,
        createdAt: new Date('2026-06-15T02:59:59Z'),
      });
      // 2026-06-15T03:00:00Z = 2026-06-15 00:00:00 ART
      const opJun15 = await seedOperation({
        variantId,
        createdAt: new Date('2026-06-15T03:00:00Z'),
      });

      const res14 = await agent.get(
        '/api/operations?fromDate=2026-06-14&toDate=2026-06-14',
      );
      expect(res14.status).toBe(200);
      expect(res14.body.data.map((o: { id: number }) => o.id)).toEqual([
        opJun14.id,
      ]);

      const res15 = await agent.get(
        '/api/operations?fromDate=2026-06-15&toDate=2026-06-15',
      );
      expect(res15.status).toBe(200);
      expect(res15.body.data.map((o: { id: number }) => o.id)).toEqual([
        opJun15.id,
      ]);
    });

    it('rechaza fechas futuras, rango invertido y fecha imposible', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-06-15T15:00:00Z'));

      const { agent } = await loginAs(Role.admin);

      expect(
        (
          await agent.get(
            '/api/operations?fromDate=2026-06-16&toDate=2026-06-16',
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await agent.get(
            '/api/operations?fromDate=2026-06-15&toDate=2026-06-14',
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await agent.get(
            '/api/operations?fromDate=2026-02-30&toDate=2026-02-30',
          )
        ).status,
      ).toBe(400);
    });

    it('filtra por term (código o nombre pg_trgm), incluye productos eliminados y operaciones anuladas', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-06-15T15:00:00Z'));

      const { agent, user } = await loginAs(Role.admin, { username: 'adminop' });
      const remera = await seedProduct({
        name: 'Remera Oversize',
        barcodes: ['REM001'],
        deletedAt: new Date('2026-06-15T14:00:00Z'),
      });
      const pantalon = await seedProduct({
        name: 'Pantalón Cargo',
        barcodes: ['PAN001'],
      });
      const op1 = await seedOperation({
        variantId: remera.variants[0].id,
        createdAt: new Date('2026-06-15T10:00:00Z'),
        userId: user.id,
        cancelledAt: new Date('2026-06-15T11:00:00Z'),
        cancelledById: user.id,
      });
      const op2 = await seedOperation({
        variantId: pantalon.variants[0].id,
        createdAt: new Date('2026-06-15T12:00:00Z'),
        userId: user.id,
      });

      const byCode = await agent.get(
        '/api/operations?fromDate=2026-06-15&toDate=2026-06-15&term=PAN001',
      );
      expect(byCode.status).toBe(200);
      expect(byCode.body.data.map((o: { id: number }) => o.id)).toEqual([
        op2.id,
      ]);

      // El producto eliminado sigue apareciendo en el historial y con su estado anulado.
      const all = await agent.get(
        '/api/operations?fromDate=2026-06-15&toDate=2026-06-15',
      );
      expect(all.body.data.map((o: { id: number }) => o.id)).toEqual([
        op2.id,
        op1.id,
      ]);
      expect(all.body.data[1].cancelledBy).toBe('adminop');

      // Term sin coincidencias devuelve página vacía.
      const empty = await agent.get(
        '/api/operations?fromDate=2026-06-15&toDate=2026-06-15&term=zzzzinexistente',
      );
      expect(empty.body).toEqual({
        data: [],
        total: 0,
        page: 1,
        pageSize: 50,
        totalPages: 0,
      });
    });

    it('calcula totales excluyendo anuladas y filtrando por tipo', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-06-15T15:00:00Z'));

      const { agent, user } = await loginAs(Role.admin);
      const product = await seedProduct();
      const variantId = product.variants[0].id;

      await seedOperation({
        variantId,
        type: OperationType.venta,
        quantity: 2,
        unitPrice: 1000,
        createdAt: new Date('2026-06-15T10:00:00Z'),
      });
      await seedOperation({
        variantId,
        type: OperationType.venta,
        quantity: 1,
        unitPrice: 500,
        createdAt: new Date('2026-06-15T11:00:00Z'),
        cancelledAt: new Date('2026-06-15T12:00:00Z'),
        cancelledById: user.id,
      });
      await seedOperation({
        variantId,
        type: OperationType.compra,
        quantity: 3,
        unitPrice: 400,
        createdAt: new Date('2026-06-15T10:30:00Z'),
      });

      const ventas = await agent.get(
        '/api/operations/total?fromDate=2026-06-15&toDate=2026-06-15&type=venta',
      );
      expect(ventas.status).toBe(200);
      expect(ventas.body).toEqual({
        fromDate: '2026-06-15',
        toDate: '2026-06-15',
        type: OperationType.venta,
        total: 2000,
        count: 1,
      });

      const emptyRange = await agent.get(
        '/api/operations/total?fromDate=2026-06-10&toDate=2026-06-10&type=venta',
      );
      expect(emptyRange.body.total).toBe(0);
      expect(emptyRange.body.count).toBe(0);
    });
  });
});
