import 'reflect-metadata';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, inject, vi } from 'vitest';
import {
  cloudinaryMocks,
  resetCloudinaryFakes,
  setupCloudinaryHappyPath,
} from '../helpers/fakes.js';
import { clearTestContext, getApp, getPrisma, setTestContext } from './test-context.js';

vi.mock('cloudinary', () => ({
  v2: {
    config: cloudinaryMocks.config,
    uploader: {
      upload_stream: cloudinaryMocks.uploadStream,
      destroy: cloudinaryMocks.destroy,
    },
  },
}));

const ADVISORY_LOCK_ID = 7357001;
const TRUNCATE_SQL =
  'TRUNCATE TABLE operations, product_variants, product_barcodes, products, auth_sessions, login_attempts, users RESTART IDENTITY CASCADE';

const pgBaseUri = inject('pgBaseUri');
const templateDb = inject('templateDb');

// Guarda explícita de seguridad: nunca correr integración contra producción ni hosts remotos.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Abortando tests de integración: NODE_ENV === "production"');
}
const parsedHost = new URL(pgBaseUri).hostname;
if (parsedHost !== '127.0.0.1' && parsedHost !== 'localhost') {
  throw new Error(
    `Abortando tests de integración: la DB (${parsedHost}) no es local`,
  );
}

const rawPoolId = process.env.VITEST_POOL_ID ?? '1';
const workerDb = `kleta_test_w${rawPoolId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
const workerUri = `${pgBaseUri}/${workerDb}`;

let maintenanceClient: pg.Client | null = null;

beforeAll(async () => {
  maintenanceClient = new pg.Client({ connectionString: `${pgBaseUri}/postgres` });
  await maintenanceClient.connect();

  await maintenanceClient.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
  try {
    await maintenanceClient.query(`DROP DATABASE IF EXISTS ${workerDb} WITH (FORCE)`);
    await maintenanceClient.query(
      `CREATE DATABASE ${workerDb} TEMPLATE ${templateDb}`,
    );
  } finally {
    await maintenanceClient.query('SELECT pg_advisory_unlock($1)', [
      ADVISORY_LOCK_ID,
    ]);
  }

  process.env.DATABASE_URL = workerUri;
  setupCloudinaryHappyPath();

  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../../src/app.module.js');
  const { configureApp } = await import('../../src/app.setup.js');
  const { PrismaService } = await import('../../src/prisma/prisma.service.js');

  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app as Parameters<typeof configureApp>[0]);
  await app.init();

  setTestContext({
    app: app as Parameters<typeof setTestContext>[0]['app'],
    prisma: app.get(PrismaService),
    dbUri: workerUri,
  });
});

beforeEach(() => {
  // mockReset: true limpia implementaciones de vi.fn entre tests; restauramos el camino feliz de Cloudinary.
  setupCloudinaryHappyPath();
});

afterEach(async () => {
  vi.useRealTimers();
  resetCloudinaryFakes();
  await getPrisma().$executeRawUnsafe(TRUNCATE_SQL);
});

afterAll(async () => {
  try {
    await getApp().close();
  } catch {
    // Si beforeAll falló antes de crear la app, continuamos con la limpieza de DB.
  }
  clearTestContext();

  if (maintenanceClient) {
    try {
      await maintenanceClient.query(
        `DROP DATABASE IF EXISTS ${workerDb} WITH (FORCE)`,
      );
    } finally {
      await maintenanceClient.end();
      maintenanceClient = null;
    }
  }
});
