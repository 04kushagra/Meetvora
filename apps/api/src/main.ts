import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { config } from './config';
import { closePool } from './db';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api/v1');
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);

  // Conservative headers for the JSON API; the web container adds its own CSP.
  app.use((_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    next();
  });

  await app.listen(config.port, config.host);
  console.log(
    `meetvora-api listening on http://${config.host}:${config.port}/api/v1/health (${config.nodeEnv})`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`received ${signal}; shutting down`);
    try {
      await app.close();
    } finally {
      await closePool();
    }
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void shutdown(signal)
        .then(() => process.exit(0))
        .catch((error: unknown) => {
          console.error('graceful shutdown failed', error);
          process.exit(1);
        });
    });
  }
}

bootstrap().catch((error: unknown) => {
  console.error('meetvora-api failed to start', error);
  process.exit(1);
});
