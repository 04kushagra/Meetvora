import { Body, Controller, Param, Post } from '@nestjs/common';
import { BookingsService, type CreatedBooking } from './bookings.service';

@Controller('public/cards/:handle/bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  /** POST /api/v1/public/cards/:handle/bookings — visitor booking (MZ-015). */
  @Post()
  async create(
    @Param('handle') handle: string,
    @Body() body: unknown,
  ): Promise<{ booking: CreatedBooking }> {
    return this.bookings.create(handle, body ?? {});
  }
}
