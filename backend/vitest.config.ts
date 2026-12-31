import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const swcPlugin = swc.vite({
  module: { type: 'es6' },
  jsc: {
    parser: {
      syntax: 'typescript',
      decorators: true,
    },
    transform: {
      legacyDecorator: true,
      decoratorMetadata: true,
    },
  },
});

const testEnv = {
  NODE_ENV: 'test',
  TZ: 'UTC',
  DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/kleta_placeholder',
  DIRECT_URL: 'postgres://postgres@127.0.0.1:5432/kleta_placeholder',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
  JWT_REFRESH_SECRET: 'test-refresh-secret-fedcba9876543210',
  CORS_ORIGIN: 'http://localhost:5173',
  COOKIE_SECURE: 'false',
  COOKIE_SAMESITE: 'lax',
  CLOUDINARY_CLOUD_NAME: 'test-cloud',
  CLOUDINARY_API_KEY: 'test-api-key',
  CLOUDINARY_API_SECRET: 'test-api-secret',
  CLOUDINARY_FOLDER: 'kleta-test/products',
  CRON_SECRET: '',
};

export default defineConfig({
  plugins: [swcPlugin],
  test: {
    environment: 'node',
    mockReset: true,
    restoreMocks: true,
    env: testEnv,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/main.ts',
        'src/generated/**',
        'src/**/*.module.ts',
        'src/**/auth.types.ts',
        'src/**/auth.constants.ts',
        'src/**/*.d.ts',
      ],
      thresholds: {
        lines: 80,
        'src/auth/auth.service.ts': { branches: 90 },
        'src/auth/guards/jwt-auth.guard.ts': { branches: 90 },
        'src/auth/guards/roles.guard.ts': { branches: 90 },
        'src/operations/operations.service.ts': { branches: 90 },
        'src/products/products.service.ts': { branches: 90 },
        'src/uploads/image-upload.interceptor.ts': { branches: 90 },
      },
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
          mockReset: true,
          restoreMocks: true,
          env: testEnv,
          setupFiles: ['./tests/setup/unit-setup.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          mockReset: true,
          restoreMocks: true,
          env: testEnv,
          globalSetup: ['./tests/setup/global-setup.ts'],
          setupFiles: ['./tests/setup/setup.ts'],
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
