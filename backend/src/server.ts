import http from 'http';
import { app } from './app';
import { env } from './config/env';
import { logger } from './lib/logger';
import { connectWithRetry, disconnectPrisma } from './lib/prisma';

let server: http.Server | undefined;

export async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Shutting down gracefully');
  if (server) {
    await new Promise<void>((resolve) => {
      server!.close(() => resolve());
    });
    server = undefined;
  }
  await disconnectPrisma();
  logger.info('Server closed and Prisma disconnected');
  if (env.NODE_ENV !== 'test') {
    process.exit(0);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

if (process.env.ERP_WATCH_STDIN === '1') {
  process.stdin.resume();
  process.stdin.on('end', () => {
    void shutdown('STDIN_END');
  });
  process.stdin.on('close', () => {
    void shutdown('STDIN_CLOSE');
  });
}

async function bootstrap(): Promise<void> {
  try {
    await connectWithRetry(10, 2000);
    server = app.listen(env.PORT, env.HOST, () => {
      logger.info(`ERP backend listening on http://${env.HOST}:${env.PORT}`);
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : 'Startup error' },
      'Backend startup failed',
    );
    process.exit(1);
  }
}

if (env.NODE_ENV !== 'test') {
  void bootstrap();
}
