import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as https from 'https';
import { isAuthBypassAllowed } from './core/auth/auth-bypass';
import { getJwtSecret } from './core/auth/jwt-secret';
async function bootstrap() {
  // Refuse to start with a missing, placeholder or short JWT_SECRET (see jwt-secret.ts).
  getJwtSecret();
  const isProduction = process.env.NODE_ENV === 'production';
  const PORT = process.env.PORT || 5000;
  const app = await NestFactory.create(AppModule, {
    // Payment webhooks are signed over the exact bytes that were sent.
    rawBody: true,
  });
  // Enable CORS
  app.enableCors({
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-tenant-id',
      'x-terminal-id-encoded',
      'x-terminal-secret-encoded',
      'x-leave-link',
      // Auth-bypass headers are only accepted in local development.
      ...(isAuthBypassAllowed()
        ? ['x-bypass-auth', 'x-bypass-user', 'x-user-email']
        : []),
    ],
    credentials: true,
  });
  // Set global API prefix
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await app.init();

  // Railway handles SSL, so always use HTTP
  await app.listen(PORT);
}
void bootstrap();
