import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';

export type BookingRules = {
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minNoticeMinutes: number;
  maxHorizonDays: number;
};

type RulesRow = {
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  min_notice_minutes: number;
  max_horizon_days: number;
};

const FIELDS = [
  ['bufferBeforeMinutes', 'buffer_before_minutes', 0, 240],
  ['bufferAfterMinutes', 'buffer_after_minutes', 0, 240],
  ['minNoticeMinutes', 'min_notice_minutes', 0, 43200],
  ['maxHorizonDays', 'max_horizon_days', 0, 365],
] as const;

function toRules(row: RulesRow): BookingRules {
  return {
    bufferBeforeMinutes: row.buffer_before_minutes,
    bufferAfterMinutes: row.buffer_after_minutes,
    minNoticeMinutes: row.min_notice_minutes,
    maxHorizonDays: row.max_horizon_days,
  };
}

@Injectable()
export class BookingRulesService {
  /** Owner-level scheduling policy (MZ-031). */
  async getOwned(ownerId: string): Promise<BookingRules> {
    const { rows } = await getPool().query<RulesRow>(
      `SELECT buffer_before_minutes, buffer_after_minutes,
              min_notice_minutes, max_horizon_days
         FROM users WHERE id = $1`,
      [ownerId],
    );
    if (!rows[0]) throw new NotFoundException('User not found');
    return toRules(rows[0]);
  }

  /** Atomic replace of all four booking rules; unknown or partial input is rejected. */
  async replaceOwned(ownerId: string, input: unknown): Promise<BookingRules> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    const record = input as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!FIELDS.some(([apiKey]) => apiKey === key)) {
        throw new BadRequestException(`Unknown field: ${key}`);
      }
    }

    const values: number[] = [];
    for (const [apiKey, , min, max] of FIELDS) {
      const value = record[apiKey];
      if (value === undefined) throw new BadRequestException(`${apiKey} is required`);
      if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
        throw new BadRequestException(`${apiKey} must be an integer between ${min} and ${max}`);
      }
      values.push(value as number);
    }

    const { rows } = await getPool().query<RulesRow>(
      `UPDATE users
          SET buffer_before_minutes = $2,
              buffer_after_minutes = $3,
              min_notice_minutes = $4,
              max_horizon_days = $5,
              updated_at = now()
        WHERE id = $1
        RETURNING buffer_before_minutes, buffer_after_minutes,
                  min_notice_minutes, max_horizon_days`,
      [ownerId, ...values],
    );
    if (!rows[0]) throw new NotFoundException('User not found');
    return toRules(rows[0]);
  }
}
