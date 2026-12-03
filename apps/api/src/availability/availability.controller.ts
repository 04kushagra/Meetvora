import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { AvailabilityService, type AvailabilityRule } from './availability.service';

@Controller('me/availability')
@UseGuards(SessionGuard)
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  /** GET /api/v1/me/availability — owner timezone + weekly rules (MZ-012). */
  @Get()
  async getMine(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ timezone: string; rules: AvailabilityRule[] }> {
    return this.availability.getSchedule(req.user!.id);
  }

  /** PUT /api/v1/me/availability — atomic replace of the weekly schedule (MZ-012). */
  @Put()
  async putMine(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<{ timezone: string; rules: AvailabilityRule[] }> {
    return this.availability.replaceSchedule(req.user!.id, body ?? {});
  }
}
