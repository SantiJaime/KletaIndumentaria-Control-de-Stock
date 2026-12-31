import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { Role } from '../../src/generated/prisma/enums.js';
import { MAX_BARCODES } from '../../src/products/barcode.util.js';
import { loginAs } from '../helpers/auth.js';
import {
  createProductBody,
  createVariantsBody,
  MISSING_ID,
  seedOperation,
  seedProduct,
} from '../helpers/factories.js';
import {
  cloudinaryMocks,
  mockCloudinaryUploadFailure,
  uploadedFiles,
} from '../helpers/fakes.js';
import { getPrisma } from '../setup/test-context.js';

const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('Productos (/api/products)', () => {
  describe('POST /api/products', () => {
    it('crea producto con códigos y variantes, calcula totalStock y devuelve buyPrice al admin', async () => {
      const { agent } = await loginAs(Role.admin);
      const body = createProductBody({
        name: 'Campera Jean',
        buyPrice: 10000,
        sellPrice: 18500.5,
        barcodes: ['J-100', 'j100', 'J-200'],
        variants: [
          { size: 'S', color: 'Azul', stock: 3 },
          { size: 'M', color: 'Azul', stock: 4 },
        ],
      });

      const res = await agent.post('/api/products').send(body);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Campera Jean',
        buyPrice: 10000,
        sellPrice: 18500.5,
        barcodes: ['J100', 'J200'],
        totalStock: 7,
        imageUrl: null,
      });
      expect(res.body.variants).toHaveLength(2);
      expect(await getPrisma().product.count()).toBe(1);
    });

    it('rechaza sellPrice menor a buyPrice con 400', async () => {
      const { agent } = await loginAs(Role.admin);

      const res = await agent
        .post('/api/products')
        .send(createProductBody({ buyPrice: 2000, sellPrice: 1500 }));

      expect(res.status).toBe(400);
      expect(await getPrisma().product.count()).toBe(0);
    });

    it('rechaza con 409 un código que ya pertenece a un producto activo o eliminado', async () => {
      const { agent } = await loginAs(Role.admin);
      await seedProduct({ name: 'Activo', barcodes: ['ACT1'] });
      await seedProduct({
        name: 'Eliminado',
        barcodes: ['DEL1'],
        deletedAt: new Date(),
      });

      const resActive = await agent
        .post('/api/products')
        .send(createProductBody({ barcodes: ['act1'] }));
      expect(resActive.status).toBe(409);
      expect(resActive.body.conflicts).toEqual(['ACT1']);

      const resDeleted = await agent
        .post('/api/products')
        .send(createProductBody({ barcodes: ['del1'] }));
      expect(resDeleted.status).toBe(409);
      expect(resDeleted.body.message).toContain('eliminado');
    });

    it('maneja colisión concurrente de códigos (P2002) devolviendo 201 y 409', async () => {
      const { agent } = await loginAs(Role.admin);

      const [r1, r2] = await Promise.all([
        agent.post('/api/products').send(createProductBody({ barcodes: ['RACE1'] })),
        agent.post('/api/products').send(createProductBody({ barcodes: ['RACE1'] })),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      expect(await getPrisma().product.count()).toBe(1);
    });

    it('mapea P2002 de Prisma al crear producto a ConflictException (409)', async () => {
      const { agent } = await loginAs(Role.admin);
      vi.spyOn(getPrisma().product, 'create').mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: '7',
        }),
      );

      const res = await agent.post('/api/products').send(createProductBody());
      expect(res.status).toBe(409);
    });

    it('mapea P2002 de Prisma en addBarcode, addVariants, update y updateVariants a 409', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        barcodes: ['P1'],
        variants: [{ size: 'M', color: 'Negro', stock: 5 }],
      });
      const prisma = getPrisma();
      const p2002 = () =>
        new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: '7',
        });

      vi.spyOn(prisma.product, 'update').mockRejectedValueOnce(p2002());
      expect(
        (
          await agent
            .post(`/api/products/${product.id}/barcodes`)
            .send({ barcode: 'P2' })
        ).status,
      ).toBe(409);

      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(p2002());
      expect(
        (
          await agent
            .post(`/api/products/${product.id}/variants`)
            .send(createVariantsBody())
        ).status,
      ).toBe(409);

      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(p2002());
      expect(
        (
          await agent
            .patch(`/api/products/${product.id}`)
            .send({ barcodes: ['P3'] })
        ).status,
      ).toBe(409);

      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(p2002());
      expect(
        (
          await agent
            .patch(`/api/products/${product.id}/variants`)
            .send({ variants: [{ id: product.variants[0].id, stock: 9 }] })
        ).status,
      ).toBe(409);

      // Errores distintos de P2002 deben propagarse (500)
      vi.spyOn(prisma.product, 'create').mockRejectedValueOnce(
        new Error('db down'),
      );
      expect((await agent.post('/api/products').send(createProductBody())).status).toBe(500);

      vi.spyOn(prisma.product, 'update').mockRejectedValueOnce(
        new Error('db down'),
      );
      expect(
        (
          await agent
            .post(`/api/products/${product.id}/barcodes`)
            .send({ barcode: 'ERR1' })
        ).status,
      ).toBe(500);

      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
        new Error('db down'),
      );
      expect(
        (
          await agent
            .patch(`/api/products/${product.id}`)
            .send({ barcodes: ['ERR2'] })
        ).status,
      ).toBe(500);

      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
        new Error('db down'),
      );
      expect(
        (
          await agent
            .patch(`/api/products/${product.id}/variants`)
            .send({ variants: [{ id: product.variants[0].id, stock: 9 }] })
        ).status,
      ).toBe(500);
    });
  });

  describe('Lecturas y búsquedas', () => {
    it('GET /api/products pagina, excluye eliminados y oculta buyPrice al vendedor', async () => {
      const { agent: adminAgent } = await loginAs(Role.admin);
      const { agent: vendedorAgent } = await loginAs(Role.vendedor);

      await seedProduct({ name: 'Buzo', buyPrice: 500, sellPrice: 1000 });
      await seedProduct({ name: 'Remera', buyPrice: 400, sellPrice: 900 });
      await seedProduct({
        name: 'Borrado',
        deletedAt: new Date(),
      });

      const adminRes = await adminAgent.get('/api/products?page=1');
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.total).toBe(2);
      expect(adminRes.body.data.map((p: { name: string }) => p.name)).toEqual([
        'Buzo',
        'Remera',
      ]);
      expect(adminRes.body.data[0].buyPrice).toBe(500);

      const vendedorRes = await vendedorAgent.get('/api/products?page=1');
      expect(vendedorRes.status).toBe(200);
      expect(vendedorRes.body.data[0]).not.toHaveProperty('buyPrice');
    });

    it('GET /api/products/:id y /barcode/:barcode devuelven producto, 404 o 400 según corresponda', async () => {
      const { agent } = await loginAs(Role.vendedor);
      const product = await seedProduct({ barcodes: ['AbC123'] });
      await seedProduct({ barcodes: ['DEL999'], deletedAt: new Date() });

      const byId = await agent.get(`/api/products/${product.id}`);
      expect(byId.status).toBe(200);
      expect(byId.body.id).toBe(product.id);
      expect(byId.body).not.toHaveProperty('buyPrice');

      const byBarcode = await agent.get('/api/products/barcode/abc-123!');
      expect(byBarcode.status).toBe(200);
      expect(byBarcode.body.id).toBe(product.id);

      expect((await agent.get(`/api/products/${MISSING_ID}`)).status).toBe(404);
      expect((await agent.get('/api/products/barcode/DEL999')).status).toBe(404);
      expect((await agent.get('/api/products/no-numero')).status).toBe(400);
      expect((await agent.get('/api/products/barcode/---')).status).toBe(400);
    });

    it('GET /api/products/search tolera errores de tipeo (pg_trgm) y escapa comodines LIKE', async () => {
      const { agent } = await loginAs(Role.admin);
      await seedProduct({ name: 'Remera Algodón' });
      await seedProduct({ name: 'Etiqueta 50% Lana' });
      await seedProduct({ name: 'Campera Jean Azul' });

      const typo = await agent.get('/api/products/search?name=remara');
      expect(typo.status).toBe(200);
      expect(typo.body[0].name).toBe('Remera Algodón');

      // El comodín % escapado no debe coincidir con cualquier texto.
      const escaped = await agent.get(
        `/api/products/search?name=${encodeURIComponent('%%')}`,
      );
      expect(escaped.status).toBe(200);
      expect(escaped.body).toEqual([]);

      const literalPercent = await agent.get(
        `/api/products/search?name=${encodeURIComponent('50%')}`,
      );
      expect(literalPercent.status).toBe(200);
      expect(literalPercent.body[0].name).toBe('Etiqueta 50% Lana');
      expect(
        literalPercent.body.map((p: { name: string }) => p.name),
      ).not.toContain('Campera Jean Azul');
    });

    it('GET /api/products/lookup prioriza coincidencia exacta de código sobre nombre', async () => {
      const { agent } = await loginAs(Role.admin);
      const exact = await seedProduct({
        name: 'Camisa',
        barcodes: ['remera'],
      });
      await seedProduct({ name: 'Remera Lisa', barcodes: ['OTRO1'] });

      const res = await agent.get('/api/products/lookup?term=REMERA');
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].id).toBe(exact.id);

      const fallback = await agent.get('/api/products/lookup?term=Lisa');
      expect(fallback.status).toBe(200);
      expect(fallback.body.map((p: { name: string }) => p.name)).toContain(
        'Remera Lisa',
      );
    });
  });

  describe('Códigos de barras y edición de producto', () => {
    it('POST /api/products/:id/barcodes agrega, valida duplicados, límite 20 y concurrencia', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({ barcodes: ['INI1'] });
      await seedProduct({ barcodes: ['OTRO1'] });

      const added = await agent
        .post(`/api/products/${product.id}/barcodes`)
        .send({ barcode: 'n-uevo-2!' });
      expect(added.status).toBe(201);
      expect(added.body.barcodes).toEqual(['INI1', 'nuevo2']);

      // Ya pertenece al mismo producto (case-insensitive)
      expect(
        (
          await agent
            .post(`/api/products/${product.id}/barcodes`)
            .send({ barcode: 'ini1' })
        ).status,
      ).toBe(409);

      // Pertenece a otro producto
      expect(
        (
          await agent
            .post(`/api/products/${product.id}/barcodes`)
            .send({ barcode: 'OTRO1' })
        ).status,
      ).toBe(409);

      // Producto inexistente
      expect(
        (
          await agent
            .post(`/api/products/${MISSING_ID}/barcodes`)
            .send({ barcode: 'MISS1' })
        ).status,
      ).toBe(404);

      // Concurrencia
      const [r1, r2] = await Promise.all([
        agent
          .post(`/api/products/${product.id}/barcodes`)
          .send({ barcode: 'CONC1' }),
        agent
          .post(`/api/products/${product.id}/barcodes`)
          .send({ barcode: 'CONC1' }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);

      // Límite máximo (20)
      const fullProduct = await seedProduct({
        barcodes: Array.from({ length: MAX_BARCODES }, (_, i) => `FULL${i}`),
      });
      const overLimit = await agent
        .post(`/api/products/${fullProduct.id}/barcodes`)
        .send({ barcode: 'EXTRA21' });
      expect(overLimit.status).toBe(409);
    });

    it('PATCH /api/products/:id actualiza campos, reemplaza/quita códigos y valida precios contra DB', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        barcodes: ['OLD1', 'OLD2'],
        description: 'Texto',
        buyPrice: 1000,
        sellPrice: 2000,
      });

      // Mantener código cambiando mayúsculas no debe chocar consigo mismo.
      const res = await agent.patch(`/api/products/${product.id}`).send({
        barcodes: ['old1', 'NEW3'],
        description: '   ',
        sellPrice: 2500,
      });
      expect(res.status).toBe(200);
      expect(res.body.barcodes).toEqual(['old1', 'NEW3']);
      expect(res.body.description).toBeNull();
      expect(res.body.sellPrice).toBe(2500);

      // null limpia todos los códigos
      const clearCodes = await agent
        .patch(`/api/products/${product.id}`)
        .send({ barcodes: null });
      expect(clearCodes.status).toBe(200);
      expect(clearCodes.body.barcodes).toEqual([]);

      // sellPrice < buyPrice guardado
      const badPrice = await agent
        .patch(`/api/products/${product.id}`)
        .send({ sellPrice: 500 });
      expect(badPrice.status).toBe(400);

      // Producto inexistente
      expect(
        (await agent.patch(`/api/products/${MISSING_ID}`).send({ name: 'X' }))
          .status,
      ).toBe(404);
    });
  });

  describe('Variantes', () => {
    it('POST /api/products/:id/variants crea variantes de forma atómica y rechaza duplicados', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [{ size: 'M', color: 'Negro', stock: 5 }],
      });

      // Uno válido + uno duplicado: no debe crearse ninguno.
      const conflict = await agent.post(`/api/products/${product.id}/variants`).send({
        variants: [
          { size: 'L', color: 'Blanco', stock: 3 },
          { size: 'm', color: 'negro', stock: 1 },
        ],
      });
      expect(conflict.status).toBe(409);
      expect(conflict.body.conflicts).toEqual(['m / negro']);
      expect(await getPrisma().productVariant.count()).toBe(1);

      // Creación válida
      const created = await agent
        .post(`/api/products/${product.id}/variants`)
        .send(createVariantsBody());
      expect(created.status).toBe(201);
      expect(created.body.variants).toHaveLength(2);

      // Producto inexistente
      expect(
        (
          await agent
            .post(`/api/products/${MISSING_ID}/variants`)
            .send(createVariantsBody())
        ).status,
      ).toBe(404);

      // Concurrencia
      const [r1, r2] = await Promise.all([
        agent
          .post(`/api/products/${product.id}/variants`)
          .send({ variants: [{ size: 'XL', color: 'Rojo', stock: 2 }] }),
        agent
          .post(`/api/products/${product.id}/variants`)
          .send({ variants: [{ size: 'XL', color: 'Rojo', stock: 2 }] }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    });

    it('PATCH /api/products/:id/variants actualiza varias variantes y valida conflictos', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [
          { size: 'S', color: 'Negro', stock: 2 },
          { size: 'M', color: 'Negro', stock: 4 },
        ],
      });
      const [v1, v2] = product.variants;

      const updated = await agent
        .patch(`/api/products/${product.id}/variants`)
        .send({
          variants: [
            { id: v1.id, stock: 8 },
            { id: v2.id, color: 'Gris' },
          ],
        });
      expect(updated.status).toBe(200);
      expect(updated.body.totalStock).toBe(12);

      // Duplicado resultante
      const dup = await agent
        .patch(`/api/products/${product.id}/variants`)
        .send({ variants: [{ id: v2.id, size: 's', color: 'negro' }] });
      expect(dup.status).toBe(409);

      // Variante ajena / inexistente
      const missingVar = await agent
        .patch(`/api/products/${product.id}/variants`)
        .send({ variants: [{ id: MISSING_ID, stock: 1 }] });
      expect(missingVar.status).toBe(404);

      // Producto inexistente
      const missingProd = await agent
        .patch(`/api/products/${MISSING_ID}/variants`)
        .send({ variants: [{ id: v1.id, stock: 1 }] });
      expect(missingProd.status).toBe(404);
    });

    it('DELETE /api/products/:id/variants/:variantId borra sin operaciones y bloquea con 409 si tiene operaciones', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({
        variants: [
          { size: 'S', color: 'Negro', stock: 2 },
          { size: 'M', color: 'Negro', stock: 4 },
        ],
      });
      const [unused, used] = product.variants;
      await seedOperation({ variantId: used.id });

      const removed = await agent.delete(
        `/api/products/${product.id}/variants/${unused.id}`,
      );
      expect(removed.status).toBe(200);
      expect(removed.body.variants).toHaveLength(1);

      const blocked = await agent.delete(
        `/api/products/${product.id}/variants/${used.id}`,
      );
      expect(blocked.status).toBe(409);

      expect(
        (
          await agent.delete(
            `/api/products/${product.id}/variants/${MISSING_ID}`,
          )
        ).status,
      ).toBe(404);
    });
  });

  describe('Fotos de productos (Cloudinary)', () => {
    it('sube la foto multipart, verifica bytes enviados y guarda imageUrl en DB', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct();

      const res = await agent
        .post(`/api/products/${product.id}/image`)
        .attach('image', JPEG_HEADER, {
          filename: 'remera.jpg',
          contentType: 'image/jpeg',
        });

      expect(res.status).toBe(201);
      expect(res.body.imageUrl).toContain(`kleta-test/products/${product.id}`);
      expect(uploadedFiles).toHaveLength(1);
      expect(uploadedFiles[0].buffer.equals(JPEG_HEADER)).toBe(true);

      const dbProduct = await getPrisma().product.findUniqueOrThrow({
        where: { id: product.id },
      });
      expect(dbProduct.imageUrl).toBe(res.body.imageUrl);
    });

    it('rechaza sin archivo (400), formato inválido (400) y archivo > 4 MB (413)', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct();

      expect(
        (await agent.post(`/api/products/${product.id}/image`)).status,
      ).toBe(400);

      expect(
        (
          await agent
            .post(`/api/products/${product.id}/image`)
            .attach('image', Buffer.from('%PDF-1.4'), {
              filename: 'doc.pdf',
              contentType: 'application/pdf',
            })
        ).status,
      ).toBe(400);

      const tooBig = Buffer.alloc(4 * 1024 * 1024 + 1, 0x01);
      expect(
        (
          await agent
            .post(`/api/products/${product.id}/image`)
            .attach('image', tooBig, {
              filename: 'grande.jpg',
              contentType: 'image/jpeg',
            })
        ).status,
      ).toBe(413);
    });

    it('si Cloudinary falla responde 502 sin pisar imageUrl en DB', async () => {
      const { agent } = await loginAs(Role.admin);
      const existingUrl = 'https://res.cloudinary.com/demo/image/upload/v1/old.jpg';
      const product = await seedProduct({ imageUrl: existingUrl });
      mockCloudinaryUploadFailure(new Error('cloudinary down'));

      const res = await agent
        .post(`/api/products/${product.id}/image`)
        .attach('image', JPEG_HEADER, {
          filename: 'remera.jpg',
          contentType: 'image/jpeg',
        });

      expect(res.status).toBe(502);
      const dbProduct = await getPrisma().product.findUniqueOrThrow({
        where: { id: product.id },
      });
      expect(dbProduct.imageUrl).toBe(existingUrl);
    });

    it('DELETE /api/products/:id/image borra en Cloudinary y en DB; si no tiene foto no llama a Cloudinary', async () => {
      const { agent } = await loginAs(Role.admin);
      const withoutImage = await seedProduct({ imageUrl: null });
      const withImage = await seedProduct({
        imageUrl: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
      });

      const noop = await agent.delete(`/api/products/${withoutImage.id}/image`);
      expect(noop.status).toBe(200);
      expect(cloudinaryMocks.destroy).not.toHaveBeenCalled();

      const removed = await agent.delete(`/api/products/${withImage.id}/image`);
      expect(removed.status).toBe(200);
      expect(removed.body.imageUrl).toBeNull();
      expect(cloudinaryMocks.destroy).toHaveBeenCalledWith(
        `kleta-test/products/${withImage.id}`,
        { resource_type: 'image', invalidate: true },
      );
    });
  });

  describe('DELETE /api/products/:id (soft delete)', () => {
    it('marca deletedAt, oculta de lecturas y conserva los códigos de barras', async () => {
      const { agent } = await loginAs(Role.admin);
      const product = await seedProduct({ barcodes: ['KEEP1'] });

      const del = await agent.delete(`/api/products/${product.id}`);
      expect(del.status).toBe(204);

      const dbProduct = await getPrisma().product.findUniqueOrThrow({
        where: { id: product.id },
      });
      expect(dbProduct.deletedAt).not.toBeNull();

      expect((await agent.get(`/api/products/${product.id}`)).status).toBe(404);
      expect((await agent.delete(`/api/products/${product.id}`)).status).toBe(
        404,
      );

      // No se puede reutilizar el código del producto eliminado.
      const reuse = await agent
        .post('/api/products')
        .send(createProductBody({ barcodes: ['KEEP1'] }));
      expect(reuse.status).toBe(409);
    });
  });
});
