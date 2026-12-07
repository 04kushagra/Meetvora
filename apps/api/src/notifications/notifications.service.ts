import { Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';

export type NotificationType =
  | 'new_booking'
  | 'booking_cancelled'
  | 'booking_rescheduled'
  | 'new_lead';

export type OwnerNotification = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};

export type NotificationList = {
  unreadCount: number;
  notifications: OwnerNotification[];
};

type NotificationRow = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  read_at: Date | null;
  created_at: Date;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FEED_LIMIT = 100;

function toNotification(row: NotificationRow): OwnerNotification {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    readAt: row.read_at ? row.read_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

@Injectable()
export class NotificationsService {
  /**
   * Owner-scoped notification feed (MZ-026). Newest first, capped at the most
   * recent 100 rows while the unread count still covers the owner's full feed.
   */
  async listOwned(ownerId: string): Promise<NotificationList> {
    const [{ rows }, { rows: countRows }] = await Promise.all([
      getPool().query<NotificationRow>(
        `SELECT id, type, title, body, read_at, created_at
           FROM notifications
          WHERE owner_id = $1
          ORDER BY created_at DESC, id
          LIMIT ${FEED_LIMIT}`,
        [ownerId],
      ),
      getPool().query<{ unread_count: number }>(
        `SELECT count(*)::int AS unread_count
           FROM notifications
          WHERE owner_id = $1 AND read_at IS NULL`,
        [ownerId],
      ),
    ]);
    return {
      unreadCount: countRows[0]?.unread_count ?? 0,
      notifications: rows.map(toNotification),
    };
  }

  /**
   * Mark one owner notification read. Repeating the request is idempotent:
   * the original read timestamp is preserved and a foreign/unknown id is a
   * 404 rather than a cross-owner update.
   */
  async markRead(
    ownerId: string,
    id: unknown,
  ): Promise<{ unreadCount: number; notification: OwnerNotification }> {
    if (typeof id !== 'string' || !UUID_RE.test(id)) {
      throw new NotFoundException('Notification not found');
    }
    const { rows } = await getPool().query<NotificationRow>(
      `UPDATE notifications
          SET read_at = COALESCE(read_at, now())
        WHERE id = $1 AND owner_id = $2
        RETURNING id, type, title, body, read_at, created_at`,
      [id, ownerId],
    );
    if (!rows[0]) throw new NotFoundException('Notification not found');

    const { rows: countRows } = await getPool().query<{ unread_count: number }>(
      `SELECT count(*)::int AS unread_count
         FROM notifications
        WHERE owner_id = $1 AND read_at IS NULL`,
      [ownerId],
    );
    return {
      unreadCount: countRows[0]?.unread_count ?? 0,
      notification: toNotification(rows[0]),
    };
  }
}
