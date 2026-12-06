import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { BookingListService, type OwnerBookingList } from './booking-list.service';

@Controller('me/bookings')
@UseGuards(SessionGuard)
export class BookingListController {
  constructor(private readonly bookingList: BookingListService) {}

  /** GET /api/v1/me/bookings?view=upcoming|past|cancelled — owner list (MZ-024). */
  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('view') view: unknown,
  ): Promise<OwnerBookingList> {
    return this.bookingList.listOwned(req.user!.id, view);
  }
}
