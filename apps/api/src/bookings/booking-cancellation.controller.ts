import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  BookingCancellationService,
  type CancelledBooking,
} from './booking-cancellation.service';

@Controller('public/bookings')
export class BookingCancellationController {
  constructor(private readonly cancellation: BookingCancellationService) {}

  /** POST /api/v1/public/bookings/:reference/cancel — token-protected (MZ-018). */
  @Post(':reference/cancel')
  @HttpCode(200)
  async cancel(
    @Req() req: Request,
    @Param('reference') reference: string,
    @Body() body: unknown,
  ): Promise<{ booking: CancelledBooking }> {
    return this.cancellation.cancel(reference, body, req.ip ?? 'unknown');
  }
}
