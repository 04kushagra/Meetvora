import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SlotsModule } from '../slots/slots.module';
import { BookingCalendarController } from './booking-calendar.controller';
import { BookingCalendarService } from './booking-calendar.service';
import { BookingCancellationController } from './booking-cancellation.controller';
import { BookingCancellationService } from './booking-cancellation.service';
import { BookingListController } from './booking-list.controller';
import { BookingListService } from './booking-list.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuthModule, SlotsModule],
  controllers: [
    BookingsController,
    BookingCalendarController,
    BookingCancellationController,
    BookingListController,
  ],
  providers: [
    BookingsService,
    BookingCalendarService,
    BookingCancellationService,
    BookingListService,
  ],
})
export class BookingsModule {}
