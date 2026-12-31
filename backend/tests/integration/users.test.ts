import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Role } from '../../src/generated/prisma/enums.js';
import { loginAs } from '../helpers/auth.js';
import { createUserBody } from '../helpers/factories.js';
import { getHttpServer, getPrisma } from '../setup/test-context.js';

describe('Usuarios (/api/users)', () => {
  it('permite al admin crear un usuario con nombre en minúsculas y hash bcrypt real', async () => {
    const { agent } = await loginAs(Role.admin);

    const res = await agent.post('/api/users').send(
      createUserBody({
        username: '  SofiaLopez  ',
        password: 'miPassword123',
        role: Role.vendedor,
      }),
    );

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      username: 'sofialopez',
      role: Role.vendedor,
    });
    expect(res.body).not.toHaveProperty('passwordHash');

    const dbUser = await getPrisma().user.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(dbUser.passwordHash).not.toBe('miPassword123');
    expect(await bcrypt.compare('miPassword123', dbUser.passwordHash)).toBe(
      true,
    );

    // El usuario recién creado puede iniciar sesión.
    const loginRes = await request(getHttpServer())
      .post('/api/auth/login')
      .send({ username: 'sofialopez', password: 'miPassword123' });
    expect(loginRes.status).toBe(200);
  });

  it('responde 409 si el usuario ya existe', async () => {
    const { agent } = await loginAs(Role.admin);
    const body = createUserBody({ username: 'repetido' });

    expect((await agent.post('/api/users').send(body)).status).toBe(201);
    expect((await agent.post('/api/users').send(body)).status).toBe(409);
  });

  it.each([
    ['contraseña < 6 bytes', { password: '12345' }],
    ['contraseña > 72 bytes UTF-8', { password: 'ñ'.repeat(37) }],
    ['rol inválido', { role: 'owner' }],
  ])('responde 400 ante %s', async (_label, patch) => {
    const { agent } = await loginAs(Role.admin);

    const res = await agent.post('/api/users').send(createUserBody(patch));
    expect(res.status).toBe(400);
  });

  it('rechaza con 403 cuando un vendedor intenta crear un usuario', async () => {
    const { agent } = await loginAs(Role.vendedor);

    const res = await agent.post('/api/users').send(createUserBody());
    expect(res.status).toBe(403);
  });
});
