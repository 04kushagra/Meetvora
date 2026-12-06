import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import { BookingCalendarController } from './booking-calendar.controller';
import { BookingCalendarService } from './booking-calendar.service';
import { BookingCancellationController } from './booking-cancellation.controller';
import { BookingCancellationService } from './booking-cancellation.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [SlotsModule],
  controllers: [
    BookingsController,
    BookingCalendarController,
    BookingCancellationController,
  ],
  providers: [BookingsService, BookingCalendarService, BookingCancellationService],
})
export class BookingsModule {}
