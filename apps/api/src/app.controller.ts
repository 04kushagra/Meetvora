import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { getPool } from './db';

const STARTED_AT = Date.now();
const DB_TIMEOUT_MS = 2_000;

async function databaseReady(): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      getPool().query('SELECT 1'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('database readiness timeout')), DB_TIMEOUT_MS);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Controller()
export class AppController {
  /** Liveness: the process can serve HTTP; it does not depend on the database. */
  @Get('health')
  getHealth(): { status: string; service: string; uptimeSeconds: number } {
    return {
      status: 'ok',
      service: 'meetvora-api',
      uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
    };
  }

  /** Readiness: the API can reach PostgreSQL and is accepting traffic. */
  @Get('ready')
  async getReady(): Promise<{
    status: string;
    service: string;
    checks: { database: string };
  }> {
    if (!(await databaseReady())) {
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'meetvora-api',
        checks: { database: 'unavailable' },
      });
    }
    return { status: 'ok', service: 'meetvora-api', checks: { database: 'ok' } };
  }
}
