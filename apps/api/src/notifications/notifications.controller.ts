import { Controller, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import {
  NotificationsService,
  type NotificationList,
  type OwnerNotification,
} from './notifications.service';

@Controller('me/notifications')
@UseGuards(SessionGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** GET /api/v1/me/notifications — owner feed and unread count (MZ-026). */
  @Get()
  async list(@Req() req: AuthenticatedRequest): Promise<NotificationList> {
    return this.notifications.listOwned(req.user!.id);
  }

  /** PATCH /api/v1/me/notifications/:id/read — persist a read (MZ-026). */
  @Patch(':id/read')
  async markRead(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<{ unreadCount: number; notification: OwnerNotification }> {
    return this.notifications.markRead(req.user!.id, id);
  }
}
