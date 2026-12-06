import { Injectable } from '@nestjs/common';
import { getPool } from '../db';

export type SimulatedEmail = {
  id: string;
  recipientEmail: string;
  subject: string;
  templateKey: string;
  bodyText: string;
  deliveryMode: 'simulated';
  status: 'simulated';
  bookingReference: string | null;
  createdAt: string;
};

export type EmailList = {
  emails: SimulatedEmail[];
};

type EmailRow = {
  id: string;
  recipient_email: string;
  subject: string;
  template_key: string;
  body_text: string;
  delivery_mode: 'simulated';
  status: 'simulated';
  public_reference: string | null;
  created_at: Date;
};

const FEED_LIMIT = 100;

@Injectable()
export class EmailsService {
  /**
   * Owner-scoped simulated email log (MZ-027). Records are written alongside
   * bookings/cancellations; nothing here talks to an SMTP provider.
   */
  async listOwned(ownerId: string): Promise<EmailList> {
    const { rows } = await getPool().query<EmailRow>(
      `SELECT e.id, e.recipient_email, e.subject, e.template_key, e.body_text,
              e.delivery_mode, e.status, e.created_at,
              b.public_reference
         FROM email_logs e
         LEFT JOIN bookings b ON b.id = e.booking_id
        WHERE e.owner_id = $1
        ORDER BY e.created_at DESC, e.id
        LIMIT ${FEED_LIMIT}`,
      [ownerId],
    );
    return {
      emails: rows.map((row) => ({
        id: row.id,
        recipientEmail: row.recipient_email,
        subject: row.subject,
        templateKey: row.template_key,
        bodyText: row.body_text,
        deliveryMode: row.delivery_mode,
        status: row.status,
        bookingReference: row.public_reference,
        createdAt: row.created_at.toISOString(),
      })),
    };
  }
}
