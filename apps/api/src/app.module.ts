import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { AvailabilityModule } from './availability/availability.module';
import { BookingRulesModule } from './booking-rules/booking-rules.module';
import { BookingsModule } from './bookings/bookings.module';
import { CardModule } from './card/card.module';
import { EmailsModule } from './emails/emails.module';
import { LeadsModule } from './leads/leads.module';
import { MeetingTypesModule } from './meeting-types/meeting-types.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OverviewModule } from './overview/overview.module';
import { SlotsModule } from './slots/slots.module';
import { config } from './config';
import { OwnerScopeFixtureController } from './fixture/owner-scope.controller';

/** MZ-005: the owner-scope proof route exists only in NODE_ENV=test. */
const testControllers =
  config.nodeEnv === 'test' ? [OwnerScopeFixtureController] : [];

@Module({
  imports: [
    AuthModule,
    CardModule,
    AvailabilityModule,
    BookingRulesModule,
    MeetingTypesModule,
    LeadsModule,
    AnalyticsModule,
    OverviewModule,
    NotificationsModule,
    EmailsModule,
    SlotsModule,
    BookingsModule,
  ],
  controllers: [AppController, ...testControllers],
})
export class AppModule {}
