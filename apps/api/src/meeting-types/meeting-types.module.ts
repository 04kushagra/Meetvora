import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MeetingTypesController } from './meeting-types.controller';
import { MeetingTypesService } from './meeting-types.service';

@Module({
  imports: [AuthModule],
  controllers: [MeetingTypesController],
  providers: [MeetingTypesService],
})
export class MeetingTypesModule {}
