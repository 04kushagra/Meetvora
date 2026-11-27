import { Controller, Get, NotFoundException, Param, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { getPool } from '../db';

/**
 * TEST-ONLY fixture (MZ-005): proves every owner-scoped read derives identity
 * from the session and never returns another owner's rows.
 *
 * Registered ONLY when NODE_ENV=test (see app.module.ts) — the route does not
 * exist in any other environment. Tables are a hardcoded whitelist; user input
 * is never interpolated into SQL.
 */
const SCOPED_TABLES: Record<string, string> = {
  bookings: 'bookings',
  leads: 'leads',
  email_logs: 'email_logs',
};

@Controller('test/owner-scope')
@UseGuards(SessionGuard)
export class OwnerScopeFixtureController {
  @Get(':table')
  async list(@Param('table') table: string, @Req() req: AuthenticatedRequest): Promise<unknown[]> {
    const target = SCOPED_TABLES[table];
    if (!target) throw new NotFoundException();
    const user = req.user!;
    const { rows } = await getPool().query(`SELECT * FROM ${target} WHERE owner_id = $1`, [
      user.id,
    ]);
    return rows;
  }
}
