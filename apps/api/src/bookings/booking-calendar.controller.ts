import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { BookingCalendarService } from './booking-calendar.service';

@Controller('public/bookings')
export class BookingCalendarController {
  constructor(private readonly calendar: BookingCalendarService) {}

  /** GET /api/v1/public/bookings/:reference/calendar.ics?token=… (MZ-017). */
  @Get(':reference/calendar.ics')
  async download(
    @Param('reference') reference: string,
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const ics = await this.calendar.getInvite(reference, token);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="meetvora-${reference}.ics"`);
    res.setHeader('Cache-Control', 'no-store');
    return ics;
  }
}
