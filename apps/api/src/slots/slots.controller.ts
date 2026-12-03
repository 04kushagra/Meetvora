import { Controller, Get, Param, Query } from '@nestjs/common';
import { SlotsService, type Slot } from './slots.service';

@Controller('public/cards/:handle/slots')
export class SlotsController {
  constructor(private readonly slots: SlotsService) {}

  /** GET /api/v1/public/cards/:handle/slots?date=YYYY-MM-DD&duration=30&timezone=IANA */
  @Get()
  async get(
    @Param('handle') handle: string,
    @Query() query: { date?: string; duration?: string; timezone?: string },
  ): Promise<{
    timezone: string;
    ownerTimezone: string;
    date: string;
    durationMinutes: number;
    slots: Slot[];
  }> {
    return this.slots.getSlots(handle, query);
  }
}
