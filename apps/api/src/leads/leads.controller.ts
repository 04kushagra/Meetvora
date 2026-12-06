import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { LeadsService, type Lead } from './leads.service';

@Controller('me/leads')
@UseGuards(SessionGuard)
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  /** GET /api/v1/me/leads?q=… — owner-scoped captured leads (MZ-020). */
  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('q') q: unknown,
  ): Promise<{ leads: Lead[] }> {
    return { leads: await this.leads.listOwned(req.user!.id, q) };
  }
}
