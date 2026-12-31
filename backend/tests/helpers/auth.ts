import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { expect } from 'vitest';
import type { Role } from '../../src/generated/prisma/enums.js';
import { getApp, getHttpServer, getPrisma } from '../setup/test-context.js';

let userSeq = 0;

export interface SeedUserOverrides {
  username?: string;
  password?: string;
}

/** Crea un usuario en DB con costo bcrypt bajo (4 rondas) para acelerar los tests. */
export async function seedUser(role: Role, overrides: SeedUserOverrides = {}) {
  userSeq += 1;
  const username = (
    overrides.username ?? `${role}_${Date.now()}_${userSeq}`
  ).toLowerCase();
  const password = overrides.password ?? 'secreto123';
  const passwordHash = await bcrypt.hash(password, 4);

  const user = await getPrisma().user.create({
    data: { username, passwordHash, role },
  });

  return { user, password };
}

/** Crea un usuario, inicia sesión por HTTP real y devuelve el agente con cookies. */
export async function loginAs(role: Role, overrides: SeedUserOverrides = {}) {
  const { user, password } = await seedUser(role, overrides);
  const agent = request.agent(getHttpServer());
  const res = await agent
    .post('/api/auth/login')
    .send({ username: user.username, password });

  expect(res.status).toBe(200);
  return { agent, user, password };
}

export function signExpiredAccessToken(user: {
  id: number;
  username: string;
  role: Role;
}) {
  const jwt = getApp().get(JwtService);
  const config = getApp().get(ConfigService);
  return jwt.sign(
    { sub: user.id, username: user.username, role: user.role },
    {
      secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: -60,
    },
  );
}

export function signWrongSecretToken(user: {
  id: number;
  username: string;
  role: Role;
}) {
  const jwt = getApp().get(JwtService);
  return jwt.sign(
    { sub: user.id, username: user.username, role: user.role },
    {
      secret: 'otro-secreto-completamente-invalido',
      expiresIn: 900,
    },
  );
}

export function signRefreshAsAccessToken(user: { id: number }, sid = 'session-fake') {
  const jwt = getApp().get(JwtService);
  const config = getApp().get(ConfigService);
  return jwt.sign(
    { sub: user.id, sid },
    {
      secret: config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      expiresIn: 900,
    },
  );
}

export function signAlgNoneToken(payload: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.`;
}
