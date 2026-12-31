import { BadRequestException, ValidationPipe, type ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { LoginDto } from '../../../src/auth/dto/login.dto.js';
import { OperationType, Role } from '../../../src/generated/prisma/enums.js';
import { CreateOperationDto } from '../../../src/operations/dto/create-operation.dto.js';
import { DateRangeQueryDto } from '../../../src/operations/dto/date-range-query.dto.js';
import { ListOperationsQueryDto } from '../../../src/operations/dto/list-operations-query.dto.js';
import { TotalOperationsQueryDto } from '../../../src/operations/dto/total-operations-query.dto.js';
import { AddBarcodeDto } from '../../../src/products/dto/add-barcode.dto.js';
import { CreateProductDto } from '../../../src/products/dto/create-product.dto.js';
import { CreateVariantsDto } from '../../../src/products/dto/create-variants.dto.js';
import { LookupProductsQueryDto } from '../../../src/products/dto/lookup-products-query.dto.js';
import { PaginationQueryDto } from '../../../src/products/dto/pagination-query.dto.js';
import { SearchProductsQueryDto } from '../../../src/products/dto/search-products-query.dto.js';
import { UpdateProductDto } from '../../../src/products/dto/update-product.dto.js';
import { UpdateVariantsDto } from '../../../src/products/dto/update-variants.dto.js';
import { CreateUserDto } from '../../../src/users/dto/create-user.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const validate = <T>(
  metatype: new () => T,
  value: unknown,
  type: ArgumentMetadata['type'] = 'body',
) => pipe.transform(value, { type, metatype });

describe('Validación de DTOs (ValidationPipe global)', () => {
  describe('CreateProductDto', () => {
    const base = {
      name: 'Remera',
      buyPrice: 1000,
      sellPrice: 2000,
      variants: [{ size: 'M', color: 'Negro', stock: 5 }],
    };

    it('acepta límites exactos y sanitiza códigos de barras', async () => {
      const result = (await validate(CreateProductDto, {
        ...base,
        name: 'a'.repeat(80),
        description: 'd'.repeat(500),
        barcodes: ['C-123!', 'c123', '!!!', 'B 456'],
        buyPrice: 9_999_999_999.99,
        sellPrice: 9_999_999_999.99,
      })) as CreateProductDto;

      expect(result.barcodes).toEqual(['C123', 'B456']);
    });

    it.each([
      ['nombre vacío', { name: '' }],
      ['nombre 81 chars', { name: 'a'.repeat(81) }],
      ['descripción 501 chars', { description: 'd'.repeat(501) }],
      ['21 códigos de barras', { barcodes: Array.from({ length: 21 }, (_, i) => `C${i}`) }],
      ['código de 51 chars', { barcodes: ['X'.repeat(51)] }],
      ['buyPrice 0', { buyPrice: 0 }],
      ['buyPrice con 3 decimales', { buyPrice: 10.123 }],
      ['sellPrice mayor al límite', { sellPrice: 10_000_000_000 }],
      ['variantes vacías', { variants: [] }],
      ['variantes duplicadas ignoring case', { variants: [{ size: 'M', color: 'Negro', stock: 1 }, { size: 'm', color: 'negro', stock: 2 }] }],
      ['stock negativo', { variants: [{ size: 'M', color: 'Negro', stock: -1 }] }],
      ['campo no permitido', { extra: true }],
    ])('rechaza %s', async (_label, patch) => {
      await expect(
        validate(CreateProductDto, { ...base, ...patch }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('UpdateProductDto y AddBarcodeDto', () => {
    it('convierte barcodes null en [] y descripción vacía en null', async () => {
      const updated = (await validate(UpdateProductDto, {
        barcodes: null,
        description: '   ',
        name: '  Buzo  ',
      })) as UpdateProductDto;

      expect(updated.barcodes).toEqual([]);
      expect(updated.description).toBeNull();
      expect(updated.name).toBe('Buzo');
    });

    it('AddBarcodeDto limpia el código y rechaza si queda vacío', async () => {
      const ok = (await validate(AddBarcodeDto, {
        barcode: ' A-123! ',
      })) as AddBarcodeDto;
      expect(ok.barcode).toBe('A123');

      await expect(validate(AddBarcodeDto, { barcode: '---' })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('CreateVariantsDto y UpdateVariantsDto', () => {
    it('rechaza variantes repetidas por id en UpdateVariantsDto', async () => {
      await expect(
        validate(UpdateVariantsDto, {
          variants: [
            { id: 1, stock: 2 },
            { id: 1, stock: 3 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza lista vacía en CreateVariantsDto', async () => {
      await expect(
        validate(CreateVariantsDto, { variants: [] }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('CreateOperationDto', () => {
    it.each([
      { variantId: 1, type: OperationType.venta, quantity: 1 },
      { variantId: 2, type: OperationType.compra, quantity: 50 },
    ])('acepta %o', async (payload) => {
      await expect(validate(CreateOperationDto, payload)).resolves.toBeDefined();
    });

    it.each([
      { variantId: 0, type: OperationType.venta, quantity: 1 },
      { variantId: 1.2, type: OperationType.venta, quantity: 1 },
      { variantId: 1, type: 'otra', quantity: 1 },
      { variantId: 1, type: OperationType.venta, quantity: 0 },
      { variantId: 1, type: OperationType.venta, quantity: 2.5 },
    ])('rechaza %o', async (payload) => {
      await expect(validate(CreateOperationDto, payload)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Query DTOs (fechas, paginación y búsquedas)', () => {
    it('rechaza fechas imposibles o con hora', async () => {
      await expect(
        validate(
          DateRangeQueryDto,
          { fromDate: '2025-02-30', toDate: '2025-03-01' },
          'query',
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validate(
          DateRangeQueryDto,
          { fromDate: '2025-02-10T00:00:00Z', toDate: '2025-02-10' },
          'query',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('ListOperationsQueryDto convierte term vacío en undefined y valida longitud', async () => {
      const ok = (await validate(
        ListOperationsQueryDto,
        { fromDate: '2026-01-01', toDate: '2026-01-02', term: '   ' },
        'query',
      )) as ListOperationsQueryDto;
      expect(ok.term).toBeUndefined();
      expect(ok.page).toBe(1);

      await expect(
        validate(
          ListOperationsQueryDto,
          { fromDate: '2026-01-01', toDate: '2026-01-02', term: 'a' },
          'query',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('TotalOperationsQueryDto exige type válido', async () => {
      await expect(
        validate(
          TotalOperationsQueryDto,
          { fromDate: '2026-01-01', toDate: '2026-01-02', type: 'otro' },
          'query',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('PaginationQueryDto transforma a número y rechaza < 1 o no entero', async () => {
      const ok = (await validate(
        PaginationQueryDto,
        { page: '3' },
        'query',
      )) as PaginationQueryDto;
      expect(ok.page).toBe(3);

      await expect(
        validate(PaginationQueryDto, { page: '0' }, 'query'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validate(PaginationQueryDto, { page: 'abc' }, 'query'),
      ).rejects.toThrow(BadRequestException);
    });

    it('LookupProductsQueryDto y SearchProductsQueryDto exigen mínimo 2 y máximo 100 caracteres', async () => {
      await expect(
        validate(LookupProductsQueryDto, { term: ' a ' }, 'query'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        validate(SearchProductsQueryDto, { name: 'x'.repeat(101) }, 'query'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('CreateUserDto y LoginDto (límites UTF-8 de bcrypt)', () => {
    it('normaliza username y acepta contraseña de exactamente 72 bytes UTF-8', async () => {
      const pass72Bytes = 'ñ'.repeat(36); // 36 * 2 bytes = 72 bytes
      const user = (await validate(CreateUserDto, {
        username: '  Admin  ',
        password: pass72Bytes,
        role: Role.admin,
      })) as CreateUserDto;
      expect(user.username).toBe('admin');

      const login = (await validate(LoginDto, {
        username: '  VENDEDOR ',
        password: 'a'.repeat(72),
      })) as LoginDto;
      expect(login.username).toBe('vendedor');
    });

    it.each([
      ['5 bytes', '12345'],
      ['73 bytes ASCII', 'a'.repeat(73)],
      ['74 bytes con ñ multibyte', 'ñ'.repeat(37)],
    ])('CreateUserDto rechaza contraseña de %s', async (_label, password) => {
      await expect(
        validate(CreateUserDto, {
          username: 'nuevo',
          password,
          role: Role.vendedor,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('CreateUserDto rechaza rol inválido y LoginDto rechaza contraseña > 72 chars', async () => {
      await expect(
        validate(CreateUserDto, {
          username: 'nuevo',
          password: 'password123',
          role: 'superadmin',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        validate(LoginDto, {
          username: 'user',
          password: 'a'.repeat(73),
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
