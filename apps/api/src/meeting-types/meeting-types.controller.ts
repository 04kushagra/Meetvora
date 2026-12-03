import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { MeetingTypesService, type MeetingType } from './meeting-types.service';

@Controller()
export class MeetingTypesController {
  constructor(private readonly meetingTypes: MeetingTypesService) {}

  /** GET /api/v1/me/meeting-types — all three owner types (MZ-013). */
  @Get('me/meeting-types')
  @UseGuards(SessionGuard)
  async getMine(@Req() req: AuthenticatedRequest): Promise<{ types: MeetingType[] }> {
    return { types: await this.meetingTypes.getOwned(req.user!.id) };
  }

  /** PUT /api/v1/me/meeting-types — enable/disable 30/45/60 atomically. */
  @Put('me/meeting-types')
  @UseGuards(SessionGuard)
  async putMine(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<{ types: MeetingType[] }> {
    return { types: await this.meetingTypes.replaceOwned(req.user!.id, body ?? {}) };
  }

  /** GET /api/v1/public/cards/:handle/meeting-types — active types for the booking flow. */
  @Get('public/cards/:handle/meeting-types')
  async getPublic(
    @Param('handle') handle: string,
  ): Promise<{ types: { id: string; title: string; durationMinutes: number }[] }> {
    return { types: await this.meetingTypes.getPublic(handle) };
  }
}
