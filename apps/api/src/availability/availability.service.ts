import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';

type RuleRow = {
  weekday: number;
  start_local: string;
  end_local: string;
  is_active: boolean;
};

export type AvailabilityRule = {
  weekday: number;
  start: string;
  end: string;
  isActive: boolean;
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_RULES = 21;

function toRule(row: RuleRow): AvailabilityRule {
  return {
    weekday: row.weekday,
    start: row.start_local.slice(0, 5),
    end: row.end_local.slice(0, 5),
    isActive: row.is_active,
  };
}

function minutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

@Injectable()
export class AvailabilityService {
  /** Owner timezone + weekly rules, ordered by weekday then start (MZ-012). */
  async getSchedule(ownerId: string): Promise<{ timezone: string; rules: AvailabilityRule[] }> {
    const pool = getPool();
    const { rows: users } = await pool.query<{ timezone: string }>(
      'SELECT timezone FROM users WHERE id = $1',
      [ownerId],
    );
    if (!users[0]) throw new NotFoundException('User not found');
    const { rows } = await pool.query<RuleRow>(
      `SELECT weekday, start_local, end_local, is_active
         FROM availability_rules WHERE owner_id = $1
        ORDER BY weekday, start_local, id`,
      [ownerId],
    );
    return { timezone: users[0].timezone, rules: rows.map(toRule) };
  }

  /** Atomic replace of the weekly schedule; overlaps in a day are rejected. */
  async replaceSchedule(
    ownerId: string,
    input: unknown,
  ): Promise<{ timezone: string; rules: AvailabilityRule[] }> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    for (const key of Object.keys(input)) {
      if (key !== 'rules') throw new BadRequestException(`Unknown field: ${key}`);
    }
    const rules = (input as { rules?: unknown }).rules;
    if (!Array.isArray(rules)) throw new BadRequestException('rules must be an array');
    if (rules.length > MAX_RULES) {
      throw new BadRequestException(`At most ${MAX_RULES} rules are allowed`);
    }

    const parsed: AvailabilityRule[] = rules.map((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw new BadRequestException(`Rule ${i} must be an object`);
      }
      const record = item as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!['weekday', 'start', 'end', 'isActive'].includes(key)) {
          throw new BadRequestException(`Unknown field: ${key}`);
        }
      }
      const { weekday, start, end, isActive } = record;
      if (!Number.isInteger(weekday) || (weekday as number) < 0 || (weekday as number) > 6) {
        throw new BadRequestException(`Rule ${i}: weekday must be 0–6`);
      }
      if (typeof start !== 'string' || !TIME_RE.test(start)) {
        throw new BadRequestException(`Rule ${i}: start must be HH:MM (24-hour)`);
      }
      if (typeof end !== 'string' || !TIME_RE.test(end)) {
        throw new BadRequestException(`Rule ${i}: end must be HH:MM (24-hour)`);
      }
      if (minutes(start) >= minutes(end)) {
        throw new BadRequestException(`Rule ${i}: end must be after start`);
      }
      if (typeof isActive !== 'boolean') {
        throw new BadRequestException(`Rule ${i}: isActive must be a boolean`);
      }
      return { weekday: weekday as number, start, end, isActive };
    });

    // Overlap check per weekday among active windows (e.g. 09:00–12:00 + 11:00–13:00).
    for (let i = 0; i < parsed.length; i++) {
      for (let j = i + 1; j < parsed.length; j++) {
        const a = parsed[i];
        const b = parsed[j];
        if (a.weekday !== b.weekday || !a.isActive || !b.isActive) continue;
        if (minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end)) {
          throw new BadRequestException(
            `Overlapping windows on weekday ${a.weekday}: ${a.start}–${a.end} and ${b.start}–${b.end}`,
          );
        }
      }
    }

    parsed.sort((a, b) => a.weekday - b.weekday || minutes(a.start) - minutes(b.start));

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM availability_rules WHERE owner_id = $1', [ownerId]);
      for (const rule of parsed) {
        await client.query(
          `INSERT INTO availability_rules (owner_id, weekday, start_local, end_local, is_active)
           VALUES ($1, $2, $3, $4, $5)`,
          [ownerId, rule.weekday, rule.start, rule.end, rule.isActive],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return this.getSchedule(ownerId);
  }
}
