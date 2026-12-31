import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

interface TestContext {
  app: NestExpressApplication;
  prisma: PrismaService;
  dbUri: string;
}

let context: TestContext | null = null;

export function setTestContext(next: TestContext) {
  context = next;
}

export function clearTestContext() {
  context = null;
}

export function getTestContext(): TestContext {
  if (!context) {
    throw new Error('El contexto de test todavía no fue inicializado');
  }
  return context;
}

export function getApp(): NestExpressApplication {
  return getTestContext().app;
}

export function getHttpServer() {
  return getApp().getHttpServer();
}

export function getPrisma(): PrismaService {
  return getTestContext().prisma;
}
