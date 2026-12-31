import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ACCESS_COOKIE } from '../../src/auth/auth.constants.js';
import { OperationType, Role } from '../../src/generated/prisma/enums.js';
import {
  loginAs,
  seedUser,
  signAlgNoneToken,
  signExpiredAccessToken,
  signRefreshAsAccessToken,
  signWrongSecretToken,
} from '../helpers/auth.js';
import {
  createOperationBody,
  createProductBody,
  createUserBody,
  createVariantsBody,
  MISSING_ID,
  seedProduct,
} from '../helpers/factories.js';
import { getHttpServer } from '../setup/test-context.js';

type HttpMethod = 'get' | 'post' | 'patch' | 'delete';

interface RouteCase {
  name: string;
  method: HttpMethod;
  path: (ctx: { productId: number; variantId: number }) => string;
  allowed: Role[];
  body?: (ctx: { productId: number; variantId: number }) => Record<string, unknown>;
}

const ROUTES: RouteCase[] = [
  // Products
  {
    name: 'POST /api/products',
    method: 'post',
    path: () => '/api/products',
    allowed: [Role.admin],
    body: () => createProductBody(),
  },
  {
    name: 'GET /api/products',
    method: 'get',
    path: () => '/api/products',
    allowed: [Role.admin, Role.vendedor],
  },
  {
    name: 'GET /api/products/lookup',
    method: 'get',
    path: () => '/api/products/lookup?term=re',
    allowed: [Role.admin, Role.vendedor],
  },
  {
    name: 'GET /api/products/search',
    method: 'get',
    path: () => '/api/products/search?name=re',
    allowed: [Role.admin, Role.vendedor],
  },
  {
    name: 'GET /api/products/barcode/:barcode',
    method: 'get',
    path: () => '/api/products/barcode/MATRIX1',
    allowed: [Role.admin, Role.vendedor],
  },
  {
    name: 'GET /api/products/:id',
    method: 'get',
    path: ({ productId }) => `/api/products/${productId}`,
    allowed: [Role.admin, Role.vendedor],
  },
  {
    name: 'POST /api/products/:id/barcodes',
    method: 'post',
    path: ({ productId }) => `/api/products/${productId}/barcodes`,
    allowed: [Role.admin],
    body: () => ({ barcode: 'NUEVO123' }),
  },
  {
    name: 'POST /api/products/:id/variants',
    method: 'post',
    path: ({ productId }) => `/api/products/${productId}/variants`,
    allowed: [Role.admin],
    body: () => createVariantsBody(),
  },
  {
    name: 'PATCH /api/products/:id',
    method: 'patch',
    path: ({ productId }) => `/api/products/${productId}`,
    allowed: [Role.admin],
    body: () => ({ name: 'Actualizado' }),
  },
  {
    name: 'PATCH /api/products/:id/variants',
    method: 'patch',
    path: ({ productId }) => `/api/products/${productId}/variants`,
    allowed: [Role.admin],
    body: ({ variantId }) => ({ variants: [{ id: variantId, stock: 7 }] }),
  },
  {
    name: 'POST /api/products/:id/image',
    method: 'post',
    path: ({ productId }) => `/api/products/${productId}/image`,
    allowed: [Role.admin],
  },
  {
    name: 'DELETE /api/products/:id/image',
    method: 'delete',
    path: ({ productId }) => `/api/products/${productId}/image`,
    allowed: [Role.admin],
  },
  {
    name: 'DELETE /api/products/:id',
    method: 'delete',
    path: ({ productId }) => `/api/products/${productId}`,
    allowed: [Role.admin],
  },
  {
    name: 'DELETE /api/products/:id/variants/:variantId',
    method: 'delete',
    path: ({ productId, variantId }) =>
      `/api/products/${productId}/variants/${variantId}`,
    allowed: [Role.admin],
  },
  // Operations
  {
    name: 'GET /api/operations',
    method: 'get',
    path: () => '/api/operations?fromDate=2026-01-01&toDate=2026-01-01',
    allowed: [Role.admin],
  },
  {
    name: 'GET /api/operations/total',
    method: 'get',
    path: () =>
      '/api/operations/total?fromDate=2026-01-01&toDate=2026-01-01&type=venta',
    allowed: [Role.admin],
  },
  {
    name: 'POST /api/operations (venta)',
    method: 'post',
    path: () => '/api/operations',
    allowed: [Role.admin, Role.vendedor],
    body: ({ variantId }) =>
      createOperationBody(variantId, { type: OperationType.venta }),
  },
  {
    name: 'POST /api/operations (compra)',
    method: 'post',
    path: () => '/api/operations',
    allowed: [Role.admin],
    body: ({ variantId }) =>
      createOperationBody(variantId, { type: OperationType.compra }),
  },
  {
    name: 'POST /api/operations/:id/cancel',
    method: 'post',
    path: () => `/api/operations/${MISSING_ID}/cancel`,
    allowed: [Role.admin],
  },
  // Users
  {
    name: 'POST /api/users',
    method: 'post',
    path: () => '/api/users',
    allowed: [Role.admin],
    body: () => createUserBody(),
  },
];

const PUBLIC_ROUTES: Array<{
  name: string;
  method: HttpMethod;
  path: string;
  expectedNotAuthError?: boolean;
}> = [
  { name: 'GET /api/health', method: 'get', path: '/api/health', expectedNotAuthError: true },
  { name: 'POST /api/auth/login', method: 'post', path: '/api/auth/login' },
  { name: 'POST /api/auth/logout', method: 'post', path: '/api/auth/logout', expectedNotAuthError: true },
  { name: 'POST /api/auth/refresh', method: 'post', path: '/api/auth/refresh' },
  { name: 'GET /api/auth/me', method: 'get', path: '/api/auth/me' },
];

async function sendRequest(
  agent: ReturnType<typeof request.agent> | ReturnType<typeof request>,
  route: { method: HttpMethod; path: string; body?: Record<string, unknown> },
) {
  const req = agent[route.method](route.path);
  return route.body ? req.send(route.body) : req;
}

describe('Matriz de autorización y autenticación', () => {
  describe('Rutas públicas', () => {
    it.each(PUBLIC_ROUTES)('$name es accesible sin sesión', async (route) => {
      const res = await sendRequest(request(getHttpServer()), route);

      if (route.expectedNotAuthError) {
        expect(res.status).not.toBe(401);
        expect(res.status).not.toBe(403);
      } else if (route.path === '/api/auth/login') {
        // Sin body falla la validación (400), no el guard de sesión.
        expect(res.status).toBe(400);
      } else {
        // /refresh y /me son @Public(), pero sin refresh token válido responden 401 desde AuthService.
        expect(res.status).toBe(401);
      }
    });
  });

  describe.each(ROUTES)('$name', (route) => {
    it('rechaza con 401 cuando no hay sesión', async () => {
      const product = await seedProduct({ barcodes: ['MATRIX1'] });
      const ctx = { productId: product.id, variantId: product.variants[0].id };
      const res = await sendRequest(request(getHttpServer()), {
        method: route.method,
        path: route.path(ctx),
        body: route.body?.(ctx),
      });

      expect(res.status).toBe(401);
    });

    it.each([Role.admin, Role.vendedor])(
      'con rol %s respeta la matriz de permisos',
      async (role) => {
        const product = await seedProduct({ barcodes: ['MATRIX1'] });
        const ctx = { productId: product.id, variantId: product.variants[0].id };
        const { agent } = await loginAs(role);

        const res = await sendRequest(agent, {
          method: route.method,
          path: route.path(ctx),
          body: route.body?.(ctx),
        });

        if (route.allowed.includes(role)) {
          expect(res.status).not.toBe(401);
          expect(res.status).not.toBe(403);
        } else {
          expect(res.status).toBe(403);
        }
      },
    );
  });

  describe('Validación del access token en JwtAuthGuard', () => {
    it.each([
      { label: 'sin cookie', token: () => undefined },
      { label: 'JWT mal formado', token: () => 'no-es-un-jwt' },
      {
        label: 'firmado con otro secreto',
        token: (u: { id: number; username: string; role: Role }) =>
          signWrongSecretToken(u),
      },
      {
        label: 'expirado',
        token: (u: { id: number; username: string; role: Role }) =>
          signExpiredAccessToken(u),
      },
      {
        label: 'refresh token en lugar de access token',
        token: (u: { id: number; username: string; role: Role }) =>
          signRefreshAsAccessToken(u),
      },
      {
        label: 'alg: none',
        token: (u: { id: number; username: string; role: Role }) =>
          signAlgNoneToken({ sub: u.id, username: u.username, role: u.role }),
      },
    ])('responde 401 ante token $label', async ({ token }) => {
      const { user } = await seedUser(Role.admin);
      const value = token(user);
      const req = request(getHttpServer()).get('/api/products');
      if (value) req.set('Cookie', `${ACCESS_COOKIE}=${value}`);

      const res = await req;

      expect(res.status).toBe(401);
    });
  });
});
