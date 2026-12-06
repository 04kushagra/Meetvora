import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { EmailsService, type EmailList } from './emails.service';

@Controller('me/emails')
@UseGuards(SessionGuard)
export class EmailsController {
  constructor(private readonly emails: EmailsService) {}

  /** GET /api/v1/me/emails — owner-scoped simulated email records (MZ-027). */
  @Get()
  async list(@Req() req: AuthenticatedRequest): Promise<EmailList> {
    return this.emails.listOwned(req.user!.id);
  }
}
