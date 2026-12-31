import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { getApp, getHttpServer } from '../setup/test-context.js';

describe('Configuración transversal de la app HTTP', () => {
  describe('GET /api/health', () => {
    it('responde 200 { ok: true } cuando CRON_SECRET no está definido', async () => {
      const res = await request(getHttpServer()).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
    });

    it('exige Authorization Bearer correcto cuando CRON_SECRET está configurado', async () => {
      const config = getApp().get(ConfigService);
      vi.spyOn(config, 'get').mockImplementation((key: string) =>
        key === 'CRON_SECRET' ? 'secret-cron' : undefined,
      );

      const withoutHeader = await request(getHttpServer()).get('/api/health');
      expect(withoutHeader.status).toBe(401);

      const wrongSecret = await request(getHttpServer())
        .get('/api/health')
        .set('Authorization', 'Bearer incorrecto');
      expect(wrongSecret.status).toBe(401);

      const wrongLength = await request(getHttpServer())
        .get('/api/health')
        .set('Authorization', 'Bearer corto');
      expect(wrongLength.status).toBe(401);

      const valid = await request(getHttpServer())
        .get('/api/health')
        .set('Authorization', 'Bearer secret-cron');
      expect(valid.status).toBe(200);
      expect(valid.body).toEqual({ ok: true });
    });
  });

  describe('Cabeceras de seguridad (Helmet)', () => {
    it('incluye headers de seguridad y oculta X-Powered-By', async () => {
      const res = await request(getHttpServer()).get('/api/health');

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });

  describe('CORS', () => {
    it('permite el origen configurado con credentials', async () => {
      const res = await request(getHttpServer())
        .get('/api/health')
        .set('Origin', 'http://localhost:5173');

      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(
        'http://localhost:5173',
      );
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('no habilita un origen no permitido', async () => {
      const res = await request(getHttpServer())
        .get('/api/health')
        .set('Origin', 'https://evil.example');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('responde sin errores cuando el pedido no envía Origin', async () => {
      const res = await request(getHttpServer()).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('Parsing del body y rutas desconocidas', () => {
    it('responde 400 ante JSON mal formado', async () => {
      const res = await request(getHttpServer())
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{ json invalido');

      expect(res.status).toBe(400);
    });

    it('responde 413 cuando el body JSON supera el límite por defecto de Express', async () => {
      const oversized = JSON.stringify({ payload: 'a'.repeat(150 * 1024) });
      const res = await request(getHttpServer())
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send(oversized);

      expect(res.status).toBe(413);
    });

    it('responde 404 para una ruta inexistente bajo /api', async () => {
      const res = await request(getHttpServer()).get('/api/no-existe');

      expect(res.status).toBe(404);
    });
  });
});
