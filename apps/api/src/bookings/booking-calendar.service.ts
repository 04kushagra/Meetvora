import { Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';
import { hashAccessToken } from './booking-token';

type InviteRow = {
  public_reference: string;
  visitor_name: string;
  visitor_email: string;
  visitor_timezone: string;
  note: string | null;
  start_at: Date;
  end_at: Date;
  created_at: Date;
  rescheduled_at: Date | null;
  reschedule_count: number;
  meeting_title: string;
  owner_name: string;
  owner_email: string;
  owner_handle: string;
};

function icsDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function quoteParam(value: string): string {
  return `"${value.replace(/["\\]/g, '')}"`;
}

/** RFC 5545 line folding at 75 octets, continuation lines start with a space. */
function foldLine(line: string): string {
  const chunks: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (bytes + charBytes > 75) {
      chunks.push(current);
      current = ` ${char}`;
      bytes = 1 + charBytes;
    } else {
      current += char;
      bytes += charBytes;
    }
  }
  chunks.push(current);
  return chunks.join('\r\n');
}

function buildInvite(row: InviteRow): string {
  const description = [
    `Booked via Meetvora with ${row.owner_name} (@${row.owner_handle}).`,
    ...(row.note ? ['', `Note: ${row.note}`] : []),
  ].join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meetvora//Meetvora Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${row.public_reference}@meetvora.app`,
    `DTSTAMP:${icsDate(row.rescheduled_at ?? row.created_at)}`,
    `DTSTART:${icsDate(row.start_at)}`,
    `DTEND:${icsDate(row.end_at)}`,
    `SUMMARY:${escapeText(row.meeting_title)}`,
    `DESCRIPTION:${escapeText(description)}`,
    `ORGANIZER;CN=${quoteParam(row.owner_name)}:mailto:${row.owner_email}`,
    `ATTENDEE;CN=${quoteParam(row.visitor_name)};RSVP=FALSE:mailto:${row.visitor_email}`,
    'STATUS:CONFIRMED',
    `SEQUENCE:${row.reschedule_count}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

@Injectable()
export class BookingCalendarService {
  /**
   * Downloadable `.ics` for a confirmed booking (MZ-017). The booking
   * reference alone is not enough: the SHA-256 hash of the access token
   * issued at creation must match `cancel_token_hash`.
   */
  async getInvite(reference: string, token: unknown): Promise<string> {
    if (typeof token !== 'string' || token.length === 0) {
      throw new NotFoundException('Booking not found');
    }
    const hash = hashAccessToken(token);
    const { rows } = await getPool().query<InviteRow>(
      `SELECT b.public_reference, b.visitor_name, b.visitor_email, b.visitor_timezone,
              b.note, b.start_at, b.end_at, b.created_at,
              b.rescheduled_at, b.reschedule_count,
              mt.title AS meeting_title, u.display_name AS owner_name,
              u.email AS owner_email, u.handle AS owner_handle
         FROM bookings b
         JOIN meeting_types mt ON mt.id = b.meeting_type_id
         JOIN users u ON u.id = b.owner_id
        WHERE b.public_reference = $1 AND b.cancel_token_hash = $2
          AND b.status = 'confirmed'`,
      [reference, hash],
    );
    if (!rows[0]) throw new NotFoundException('Booking not found');
    return buildInvite(rows[0]);
  }
}
