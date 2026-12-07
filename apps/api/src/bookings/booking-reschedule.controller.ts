import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BookingRescheduleService,
  type RescheduledBooking,
} from './booking-reschedule.service';
import type { Slot } from '../slots/slots.service';

@Controller('public/bookings')
export class BookingRescheduleController {
  constructor(private readonly reschedule: BookingRescheduleService) {}

  /** GET /api/v1/public/bookings/:reference/reschedule-slots?token=…&date=… */
  @Get(':reference/reschedule-slots')
  async slots(
    @Req() req: Request,
    @Param('reference') reference: string,
    @Query('token') token: unknown,
    @Query('date') date: string | undefined,
  ): Promise<{
    timezone: string;
    date: string;
    durationMinutes: number;
    slots: Slot[];
  }> {
    return this.reschedule.availableSlots(reference, token, date, req.ip ?? 'unknown');
  }

  /** POST /api/v1/public/bookings/:reference/reschedule — token-protected (MZ-032). */
  @Post(':reference/reschedule')
  @HttpCode(200)
  async rescheduleBooking(
    @Req() req: Request,
    @Param('reference') reference: string,
    @Body() body: unknown,
  ): Promise<{ booking: RescheduledBooking }> {
    return this.reschedule.reschedule(reference, body, req.ip ?? 'unknown');
  }
}
