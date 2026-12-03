import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { AvailabilityModule } from './availability/availability.module';
import { CardModule } from './card/card.module';
import { MeetingTypesModule } from './meeting-types/meeting-types.module';
import { config } from './config';
import { OwnerScopeFixtureController } from './fixture/owner-scope.controller';

/** MZ-005: the owner-scope proof route exists only in NODE_ENV=test. */
const testControllers =
  config.nodeEnv === 'test' ? [OwnerScopeFixtureController] : [];

@Module({
  imports: [AuthModule, CardModule, AvailabilityModule, MeetingTypesModule],
  controllers: [AppController, ...testControllers],
})
export class AppModule {}
