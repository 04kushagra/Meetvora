import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { BookingsService, type CreatedBooking } from './bookings.service';

@Controller('public/cards/:handle/bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  /** POST /api/v1/public/cards/:handle/bookings — visitor booking (MZ-015). */
  @Post()
  async create(
    @Req() req: Request,
    @Param('handle') handle: string,
    @Body() body: unknown,
  ): Promise<{ booking: CreatedBooking }> {
    return this.bookings.create(handle, body ?? {}, req.ip ?? 'unknown');
  }
}
