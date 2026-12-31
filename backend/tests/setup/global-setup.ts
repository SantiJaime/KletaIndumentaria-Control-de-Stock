import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    pgBaseUri: string;
    templateDb: string;
  }
}

const TEMPLATE_DB = 'kleta_test_template';
const BACKEND_ROOT = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../..',
);

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('No se pudo asignar un puerto libre')));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

function assertLocalHost(uri: string) {
  const host = new URL(uri).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`Abortando tests: la DB (${host}) no es local`);
  }
}

async function prepareTemplateDb(pgBaseUri: string) {
  const adminClient = new pg.Client({ connectionString: `${pgBaseUri}/postgres` });
  await adminClient.connect();
  try {
    await adminClient.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB} WITH (FORCE)`);
    await adminClient.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  } finally {
    await adminClient.end();
  }

  const templateUri = `${pgBaseUri}/${TEMPLATE_DB}`;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: BACKEND_ROOT,
    env: {
      ...process.env,
      DATABASE_URL: templateUri,
      DIRECT_URL: templateUri,
    },
    stdio: 'pipe',
  });
}

async function dropTemplateDb(pgBaseUri: string) {
  const adminClient = new pg.Client({ connectionString: `${pgBaseUri}/postgres` });
  await adminClient.connect();
  try {
    await adminClient.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB} WITH (FORCE)`);
  } finally {
    await adminClient.end();
  }
}

export default async function globalSetup(project: TestProject) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Abortando tests: NODE_ENV no puede ser production');
  }

  // En CI se reutiliza el contenedor Postgres levantado por el workflow mediante TEST_PG_BASE_URI.
  const externalPgBaseUri = process.env.TEST_PG_BASE_URI?.replace(/\/+$/, '');
  if (externalPgBaseUri) {
    assertLocalHost(externalPgBaseUri);
    await prepareTemplateDb(externalPgBaseUri);
    project.provide('pgBaseUri', externalPgBaseUri);
    project.provide('templateDb', TEMPLATE_DB);

    return async () => {
      try {
        await dropTemplateDb(externalPgBaseUri);
      } catch {
        // Si el servicio ya se detuvo no hace falta fallar el teardown.
      }
    };
  }

  const port = await getFreePort();
  const rootDir = mkdtempSync(join(tmpdir(), 'kleta-pg-test-'));
  const dataDir = join(rootDir, 'data');
  const socketDir = join(rootDir, 'socket');
  const logFile = join(rootDir, 'postgres.log');
  mkdirSync(socketDir, { recursive: true });

  const pgBaseUri = `postgres://postgres@127.0.0.1:${port}`;
  let started = false;

  const stopAndClean = () => {
    if (started) {
      try {
        execFileSync('pg_ctl', ['-D', dataDir, '-m', 'immediate', 'stop'], {
          stdio: 'ignore',
        });
      } catch {
        // Si el proceso ya terminó no hace falta fallar el teardown.
      }
      started = false;
    }
    rmSync(rootDir, { recursive: true, force: true });
  };

  try {
    execFileSync(
      'initdb',
      ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--no-locale'],
      { stdio: 'ignore' },
    );

    const pgOptions = [
      `-h 127.0.0.1`,
      `-p ${port}`,
      `-k ${socketDir}`,
      '-F',
      '-c fsync=off',
      '-c synchronous_commit=off',
      '-c full_page_writes=off',
      '-c max_connections=100',
    ].join(' ');

    execFileSync('pg_ctl', ['-D', dataDir, '-l', logFile, '-o', pgOptions, 'start'], {
      stdio: 'ignore',
    });
    started = true;

    await prepareTemplateDb(pgBaseUri);

    project.provide('pgBaseUri', pgBaseUri);
    project.provide('templateDb', TEMPLATE_DB);
  } catch (error) {
    stopAndClean();
    throw error;
  }

  return async () => {
    stopAndClean();
  };
}
