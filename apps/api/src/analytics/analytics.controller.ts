import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { AnalyticsService, type AnalyticsSummary } from './analytics.service';

@Controller('me/analytics')
@UseGuards(SessionGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** GET /api/v1/me/analytics?window=7|30 — owner-scoped event totals (MZ-022). */
  @Get()
  async getSummary(
    @Req() req: AuthenticatedRequest,
    @Query('window') window: unknown,
  ): Promise<AnalyticsSummary> {
    return this.analytics.summary(req.user!.id, req.user!.timezone, window);
  }
}
