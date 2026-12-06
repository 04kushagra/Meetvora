import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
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
    @Param('reference') reference: string,
    @Body() body: unknown,
  ): Promise<{ booking: CancelledBooking }> {
    return this.cancellation.cancel(reference, body);
  }
}
