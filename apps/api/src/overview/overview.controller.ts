import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { OverviewService, type Overview } from './overview.service';

@Controller('me/overview')
@UseGuards(SessionGuard)
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  /** GET /api/v1/me/overview — owner dashboard summary (MZ-023). */
  @Get()
  async get(@Req() req: AuthenticatedRequest): Promise<Overview> {
    return this.overview.get(req.user!.id);
  }
}
