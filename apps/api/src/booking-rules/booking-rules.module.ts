import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BookingRulesController } from './booking-rules.controller';
import { BookingRulesService } from './booking-rules.service';

@Module({
  imports: [AuthModule],
  controllers: [BookingRulesController],
  providers: [BookingRulesService],
  exports: [BookingRulesService],
})
export class BookingRulesModule {}
