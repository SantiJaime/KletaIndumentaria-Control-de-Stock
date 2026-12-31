import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  ACCESS_COOKIE,
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE,
  REFRESH_TOKEN_TTL_SECONDS,
} from '../../../src/auth/auth.constants.js';
import {
  clearAuthCookies,
  setAccessCookie,
  setRefreshCookie,
} from '../../../src/auth/auth.cookies.js';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string, defaultValue?: string) => values[key] ?? defaultValue),
  } as unknown as ConfigService;
}

describe('auth.cookies', () => {
  it('setea cookies httpOnly con secure según NODE_ENV cuando COOKIE_SECURE no está definido', () => {
    const res = { cookie: vi.fn() } as unknown as Response;
    const prodConfig = makeConfig({ NODE_ENV: 'production' });

    setAccessCookie(res, prodConfig, 'acc');
    setRefreshCookie(res, prodConfig, 'ref');

    expect(res.cookie).toHaveBeenCalledWith(ACCESS_COOKIE, 'acc', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
    });
    expect(res.cookie).toHaveBeenCalledWith(REFRESH_COOKIE, 'ref', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
    });
  });

  it('respeta COOKIE_SECURE explícito y fuerza secure: true cuando SameSite=none', () => {
    const res = { cookie: vi.fn() } as unknown as Response;
    const devOverride = makeConfig({
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      COOKIE_SAMESITE: 'strict',
    });
    setAccessCookie(res, devOverride, 'acc');
    expect(res.cookie).toHaveBeenLastCalledWith(
      ACCESS_COOKIE,
      'acc',
      expect.objectContaining({ secure: false, sameSite: 'strict' }),
    );

    const crossSite = makeConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      COOKIE_SAMESITE: 'none',
    });
    setAccessCookie(res, crossSite, 'acc');
    expect(res.cookie).toHaveBeenLastCalledWith(
      ACCESS_COOKIE,
      'acc',
      expect.objectContaining({ secure: true, sameSite: 'none' }),
    );
  });

  it('clearAuthCookies limpia ambas cookies con las mismas opciones base', () => {
    const res = { clearCookie: vi.fn() } as unknown as Response;
    const config = makeConfig({ NODE_ENV: 'test' });

    clearAuthCookies(res, config);

    expect(res.clearCookie).toHaveBeenCalledWith(ACCESS_COOKIE, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
    });
    expect(res.clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
    });
  });
});
