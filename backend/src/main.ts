import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  await app.listen(process.env.PORT ?? 3000);
}
// Sin `await` a nivel de módulo: en Vercel `listen` queda capturado por el launcher y su promesa no se resuelve,
// así que esperar a `bootstrap()` dejaría el import colgado (el sitio responde 500 a los 60 s).
bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
