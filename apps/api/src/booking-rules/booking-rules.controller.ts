import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { BookingRulesService, type BookingRules } from './booking-rules.service';

@Controller('me/booking-rules')
@UseGuards(SessionGuard)
export class BookingRulesController {
  constructor(private readonly rules: BookingRulesService) {}

  /** GET /api/v1/me/booking-rules — owner scheduling policy (MZ-031). */
  @Get()
  async getMine(@Req() req: AuthenticatedRequest): Promise<BookingRules> {
    return this.rules.getOwned(req.user!.id);
  }

  /** PUT /api/v1/me/booking-rules — replace buffers, notice and horizon. */
  @Put()
  async putMine(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<BookingRules> {
    return this.rules.replaceOwned(req.user!.id, body ?? {});
  }
}
