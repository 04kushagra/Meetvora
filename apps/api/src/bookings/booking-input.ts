import { BadRequestException } from '@nestjs/common';

/** Booking input parsing shared by the API and unit tests (MZ-029). */
export type ParsedEmail = { display: string; normalized: string };

const UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MAX_NAME = 120;
export const MAX_EMAIL = 254;
export const MAX_NOTE = 1000;

export function parseStartAt(value: unknown): Date {
  if (typeof value !== 'string' || !UTC_RE.test(value)) {
    throw new BadRequestException('startAt must be an ISO UTC instant');
  }
  const date = new Date(value);
  // Reject rolled-over calendar dates such as 2026-02-30.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new BadRequestException('startAt must be a real UTC instant');
  }
  return date;
}

/** Trim the display form and lowercase the identity used for lead matching. */
export function parseEmail(value: unknown): ParsedEmail {
  if (typeof value !== 'string') throw new BadRequestException('email is required');
  const display = value.trim();
  const normalized = display.toLowerCase();
  if (normalized.length === 0 || normalized.length > MAX_EMAIL || !EMAIL_RE.test(normalized)) {
    throw new BadRequestException('email must be a valid address');
  }
  return { display, normalized };
}

export function parseName(value: unknown): string {
  if (typeof value !== 'string') throw new BadRequestException('name is required');
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_NAME) {
    throw new BadRequestException(`name must be 1–${MAX_NAME} characters`);
  }
  return name;
}

export function parseNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException('note must be a string');
  const note = value.trim();
  if (note.length > MAX_NOTE) {
    throw new BadRequestException(`note must be at most ${MAX_NOTE} characters`);
  }
  return note.length > 0 ? note : null;
}
