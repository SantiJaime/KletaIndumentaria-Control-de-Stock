import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_COOKIE } from '../../../src/auth/auth.constants.js';
import { JwtAuthGuard } from '../../../src/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../src/auth/guards/roles.guard.js';
import { Role } from '../../../src/generated/prisma/enums.js';

function makeContext(request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class Dummy {},
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  const config = {
    getOrThrow: vi.fn().mockReturnValue('secret'),
  } as unknown as ConfigService;

  it('permite rutas marcadas como @Public sin verificar token', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(true),
    } as unknown as Reflector;
    const jwt = { verifyAsync: vi.fn() } as unknown as JwtService;
    const guard = new JwtAuthGuard(reflector, jwt, config);

    await expect(guard.canActivate(makeContext({}))).resolves.toBe(true);
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('lanza UnauthorizedException si falta la cookie access_token', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const jwt = { verifyAsync: vi.fn() } as unknown as JwtService;
    const guard = new JwtAuthGuard(reflector, jwt, config);

    await expect(
      guard.canActivate(makeContext({ cookies: {} })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('lanza UnauthorizedException si jwt.verifyAsync falla', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const jwt = {
      verifyAsync: vi.fn().mockRejectedValue(new Error('expired')),
    } as unknown as JwtService;
    const guard = new JwtAuthGuard(reflector, jwt, config);

    await expect(
      guard.canActivate(makeContext({ cookies: { [ACCESS_COOKIE]: 'bad' } })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('asigna request.user cuando el token es válido', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const payload = { sub: 1, username: 'ana', role: Role.admin };
    const jwt = {
      verifyAsync: vi.fn().mockResolvedValue(payload),
    } as unknown as JwtService;
    const guard = new JwtAuthGuard(reflector, jwt, config);
    const req: Record<string, unknown> = {
      cookies: { [ACCESS_COOKIE]: 'good' },
    };

    await expect(guard.canActivate(makeContext(req))).resolves.toBe(true);
    expect(req.user).toEqual(payload);
  });
});

describe('RolesGuard', () => {
  it('permite cuando la ruta no define @Roles', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(makeContext({}))).toBe(true);
  });

  it('rechaza con ForbiddenException si no hay usuario o su rol no está permitido', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([Role.admin]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() => guard.canActivate(makeContext({}))).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(makeContext({ user: { role: Role.vendedor } })),
    ).toThrow(ForbiddenException);
  });

  it('permite cuando el usuario tiene un rol autorizado', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([Role.admin]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(
      guard.canActivate(makeContext({ user: { role: Role.admin } })),
    ).toBe(true);
  });
});
