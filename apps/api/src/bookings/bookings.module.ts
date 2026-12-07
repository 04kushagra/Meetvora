import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SlotsModule } from '../slots/slots.module';
import { BookingCalendarController } from './booking-calendar.controller';
import { BookingCalendarService } from './booking-calendar.service';
import { BookingCancellationController } from './booking-cancellation.controller';
import { BookingCancellationService } from './booking-cancellation.service';
import { BookingListController } from './booking-list.controller';
import { BookingListService } from './booking-list.service';
import { BookingRescheduleController } from './booking-reschedule.controller';
import { BookingRescheduleService } from './booking-reschedule.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuthModule, SlotsModule],
  controllers: [
    BookingsController,
    BookingCalendarController,
    BookingCancellationController,
    BookingRescheduleController,
    BookingListController,
  ],
  providers: [
    BookingsService,
    BookingCalendarService,
    BookingCancellationService,
    BookingRescheduleService,
    BookingListService,
  ],
})
export class BookingsModule {}
