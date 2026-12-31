import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_COOKIE,
  MAX_LOGIN_ATTEMPTS_PER_IP,
  MAX_LOGIN_ATTEMPTS_PER_USER,
  REFRESH_COOKIE,
} from '../../src/auth/auth.constants.js';
import { Role } from '../../src/generated/prisma/enums.js';
import {
  loginAs,
  seedUser,
  signExpiredAccessToken,
  signWrongSecretToken,
} from '../helpers/auth.js';
import { seedSession } from '../helpers/factories.js';
import { getApp, getHttpServer, getPrisma } from '../setup/test-context.js';

function getSetCookies(res: request.Response): string[] {
  const header = res.headers['set-cookie'];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function cookieValue(cookies: string[], name: string): string | undefined {
  const raw = cookies.find((c) => c.startsWith(`${name}=`));
  return raw?.slice(name.length + 1).split(';')[0];
}

describe('Autenticación y sesiones (/api/auth)', () => {
  describe('POST /api/auth/login', () => {
    it('inicia sesión, normaliza el usuario, devuelve UserResponseDto sin hash y setea cookies httpOnly', async () => {
      const { user, password } = await seedUser(Role.admin, {
        username: 'martina',
      });
      // Sesión vieja vencida: debe limpiarse al iniciar sesión.
      const expiredSession = await seedSession(user.id, {
        expiresAt: new Date(Date.now() - 60_000),
      });

      const res = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: '  MARTINA  ', password });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: user.id,
        username: 'martina',
        role: Role.admin,
      });
      expect(res.body).not.toHaveProperty('passwordHash');

      const cookies = getSetCookies(res);
      const accessCookie = cookies.find((c) => c.startsWith(`${ACCESS_COOKIE}=`));
      const refreshCookie = cookies.find((c) =>
        c.startsWith(`${REFRESH_COOKIE}=`),
      );
      expect(accessCookie).toContain('HttpOnly');
      expect(accessCookie).toContain('Path=/');
      expect(accessCookie).toContain('SameSite=Lax');
      expect(refreshCookie).toContain('HttpOnly');
      expect(refreshCookie).toContain('Path=/');
      expect(refreshCookie).toContain('SameSite=Lax');

      const sessions = await getPrisma().authSession.findMany({
        where: { userId: user.id },
      });
      expect(sessions).toHaveLength(1);
      expect(sessions[0].id).not.toBe(expiredSession.id);
    });

    it('devuelve el mismo mensaje 401 para usuario inexistente y contraseña incorrecta', async () => {
      const { user } = await seedUser(Role.vendedor, { username: 'ana' });

      const wrongPass = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: user.username, password: 'otra-password' });
      const missingUser = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: 'noexiste', password: 'otra-password' });

      expect(wrongPass.status).toBe(401);
      expect(missingUser.status).toBe(401);
      expect(wrongPass.body.message).toBe('Usuario o contraseña incorrectos');
      expect(missingUser.body.message).toBe(wrongPass.body.message);
    });

    it('limita intentos por usuario e IP (5), no anota intentos bloqueados y no bloquea a otro usuario', async () => {
      const { user: userA, password: passA } = await seedUser(Role.vendedor, {
        username: 'uno',
      });
      const { user: userB, password: passB } = await seedUser(Role.vendedor, {
        username: 'dos',
      });

      for (let i = 0; i < MAX_LOGIN_ATTEMPTS_PER_USER; i += 1) {
        const res = await request(getHttpServer())
          .post('/api/auth/login')
          .send({ username: userA.username, password: 'mal' });
        expect(res.status).toBe(401);
      }

      // Incluso con contraseña válida, el 6to intento responde 429.
      const blocked = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: userA.username, password: passA });
      expect(blocked.status).toBe(429);

      const attemptsInDb = await getPrisma().loginAttempt.count({
        where: { username: userA.username },
      });
      expect(attemptsInDb).toBe(MAX_LOGIN_ATTEMPTS_PER_USER);

      // Otro usuario desde la misma IP todavía puede ingresar.
      const otherOk = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: userB.username, password: passB });
      expect(otherOk.status).toBe(200);
    });

    it('limita intentos totales por IP (20) entre distintos usuarios', async () => {
      const { user: target, password } = await seedUser(Role.admin, {
        username: 'target',
      });

      for (let i = 0; i < MAX_LOGIN_ATTEMPTS_PER_IP; i += 1) {
        const res = await request(getHttpServer())
          .post('/api/auth/login')
          .send({ username: `probe_${i}`, password: 'mal' });
        expect(res.status).toBe(401);
      }

      const blocked = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: target.username, password });
      expect(blocked.status).toBe(429);
    });

    it('borra los intentos previos del usuario/IP y los antiguos al ingresar correctamente', async () => {
      const { user, password } = await seedUser(Role.vendedor, {
        username: 'lucia',
      });
      const oldDate = new Date(Date.now() - 20 * 60 * 1000);
      await getPrisma().loginAttempt.create({
        data: { username: 'viejo', ip: '10.0.0.1', createdAt: oldDate },
      });

      await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: user.username, password: 'mal' });
      expect(
        await getPrisma().loginAttempt.count({
          where: { username: user.username },
        }),
      ).toBe(1);

      const ok = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: user.username, password });
      expect(ok.status).toBe(200);
      expect(await getPrisma().loginAttempt.count()).toBe(0);
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('emite un nuevo access_token sin rotar el refresh_token', async () => {
      const { user, password } = await seedUser(Role.admin);
      const loginRes = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: user.username, password });
      const loginCookies = getSetCookies(loginRes);
      const refreshToken = cookieValue(loginCookies, REFRESH_COOKIE)!;

      const res = await request(getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE}=${refreshToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: user.id,
        username: user.username,
        role: Role.admin,
      });

      const refreshCookies = getSetCookies(res);
      expect(cookieValue(refreshCookies, ACCESS_COOKIE)).toBeTruthy();
      expect(cookieValue(refreshCookies, REFRESH_COOKIE)).toBeUndefined();
    });

    it('responde 401 y limpia cookies si el refresh token falta o es inválido', async () => {
      const res = await request(getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE}=token-invalido`);

      expect(res.status).toBe(401);
      const cookies = getSetCookies(res);
      expect(cookies.some((c) => c.startsWith(`${ACCESS_COOKIE}=;`))).toBe(true);
      expect(cookies.some((c) => c.startsWith(`${REFRESH_COOKIE}=;`))).toBe(
        true,
      );
    });

    it('responde 401 si la sesión fue borrada o expiró en DB', async () => {
      const { user } = await seedUser(Role.vendedor);
      const expiredSession = await seedSession(user.id, {
        expiresAt: new Date(Date.now() - 1000),
      });
      const jwt = getApp().get(JwtService);
      const config = getApp().get(ConfigService);
      const refreshSecret = config.getOrThrow<string>('JWT_REFRESH_SECRET');
      const tokenExpiredInDb = jwt.sign(
        { sub: user.id, sid: expiredSession.id },
        { secret: refreshSecret, expiresIn: 3600 },
      );

      const expiredRes = await request(getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE}=${tokenExpiredInDb}`);
      expect(expiredRes.status).toBe(401);

      const deletedToken = jwt.sign(
        { sub: user.id, sid: '00000000-0000-4000-8000-000000000000' },
        { secret: refreshSecret, expiresIn: 3600 },
      );
      const deletedRes = await request(getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE}=${deletedToken}`);
      expect(deletedRes.status).toBe(401);
    });

    it('responde 401 si el sub del token no coincide con el dueño de la sesión', async () => {
      const { user: owner } = await seedUser(Role.vendedor);
      const { user: other } = await seedUser(Role.admin);
      const session = await seedSession(owner.id);
      const jwt = getApp().get(JwtService);
      const config = getApp().get(ConfigService);
      const spoofed = jwt.sign(
        { sub: other.id, sid: session.id },
        {
          secret: config.getOrThrow<string>('JWT_REFRESH_SECRET'),
          expiresIn: 3600,
        },
      );

      const res = await request(getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE}=${spoofed}`);
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/auth/me', () => {
    it('devuelve el usuario con access_token válido sin reemitir cookie', async () => {
      const { agent, user } = await loginAs(Role.vendedor);

      const res = await agent.get('/api/auth/me');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: user.id,
        username: user.username,
        role: Role.vendedor,
      });
      expect(getSetCookies(res)).toEqual([]);
    });

    it('renueva access_token usando refresh_token cuando el access_token venció o es inválido', async () => {
      const { user, password } = await seedUser(Role.admin);
      const loginRes = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: user.username, password });
      const refreshToken = cookieValue(getSetCookies(loginRes), REFRESH_COOKIE)!;

      const expiredAccess = signExpiredAccessToken(user);
      const resExpired = await request(getHttpServer())
        .get('/api/auth/me')
        .set(
          'Cookie',
          `${ACCESS_COOKIE}=${expiredAccess}; ${REFRESH_COOKIE}=${refreshToken}`,
        );
      expect(resExpired.status).toBe(200);
      expect(resExpired.body.id).toBe(user.id);
      expect(cookieValue(getSetCookies(resExpired), ACCESS_COOKIE)).toBeTruthy();

      const wrongAccess = signWrongSecretToken(user);
      const resWrong = await request(getHttpServer())
        .get('/api/auth/me')
        .set(
          'Cookie',
          `${ACCESS_COOKIE}=${wrongAccess}; ${REFRESH_COOKIE}=${refreshToken}`,
        );
      expect(resWrong.status).toBe(200);
      expect(cookieValue(getSetCookies(resWrong), ACCESS_COOKIE)).toBeTruthy();
    });

    it('responde 401 y limpia cookies cuando ambos tokens son inválidos', async () => {
      const res = await request(getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', `${ACCESS_COOKIE}=mal; ${REFRESH_COOKIE}=mal`);

      expect(res.status).toBe(401);
      const cookies = getSetCookies(res);
      expect(cookies.some((c) => c.startsWith(`${ACCESS_COOKIE}=;`))).toBe(true);
      expect(cookies.some((c) => c.startsWith(`${REFRESH_COOKIE}=;`))).toBe(
        true,
      );
    });
  });

  describe('POST /api/auth/logout', () => {
    it('borra la sesión en DB, invalida el refresh token y limpia las cookies', async () => {
      const { user, password } = await seedUser(Role.admin);
      const loginRes = await request(getHttpServer())
        .post('/api/auth/login')
        .send({ username: user.username, password });
      const refreshToken = cookieValue(getSetCookies(loginRes), REFRESH_COOKIE)!;
      expect(await getPrisma().authSession.count()).toBe(1);

      const logoutRes = await request(getHttpServer())
        .post('/api/auth/logout')
        .set('Cookie', `${REFRESH_COOKIE}=${refreshToken}`);
      expect(logoutRes.status).toBe(204);
      expect(await getPrisma().authSession.count()).toBe(0);

      const cookies = getSetCookies(logoutRes);
      expect(cookies.some((c) => c.startsWith(`${ACCESS_COOKIE}=;`))).toBe(true);
      expect(cookies.some((c) => c.startsWith(`${REFRESH_COOKIE}=;`))).toBe(
        true,
      );

      const refreshAfterLogout = await request(getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE}=${refreshToken}`);
      expect(refreshAfterLogout.status).toBe(401);
    });

    it('responde 204 incluso sin cookies', async () => {
      const res = await request(getHttpServer()).post('/api/auth/logout');
      expect(res.status).toBe(204);
    });
  });
});
