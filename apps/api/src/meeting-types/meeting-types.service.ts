import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';

export type MeetingType = {
  id: string;
  title: string;
  durationMinutes: number;
  isActive: boolean;
};

type Row = {
  id: string;
  title: string;
  duration_minutes: number;
  is_active: boolean;
};

const MAX_TITLE = 80;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toType(row: Row): MeetingType {
  return {
    id: row.id,
    title: row.title,
    durationMinutes: row.duration_minutes,
    isActive: row.is_active,
  };
}

@Injectable()
export class MeetingTypesService {
  /** All three owner types (including disabled) ordered by duration (MZ-013). */
  async getOwned(ownerId: string): Promise<MeetingType[]> {
    const { rows } = await getPool().query<Row>(
      `SELECT id, title, duration_minutes, is_active
         FROM meeting_types WHERE owner_id = $1
        ORDER BY duration_minutes, created_at`,
      [ownerId],
    );
    return rows.map(toType);
  }

  /** Public booking flow sees active types only, scoped to the published card owner. */
  async getPublic(handle: string): Promise<{ id: string; title: string; durationMinutes: number }[]> {
    const { rows } = await getPool().query<Row>(
      `SELECT mt.id, mt.title, mt.duration_minutes
         FROM meeting_types mt
         JOIN cards c ON c.user_id = mt.owner_id
         JOIN users u ON u.id = c.user_id
        WHERE u.handle = $1 AND c.is_published AND mt.is_active
        ORDER BY mt.duration_minutes`,
      [handle],
    );
    if (rows.length === 0) {
      // Distinguish "no active types" from "no such/unpublished card".
      const { rowCount } = await getPool().query(
        `SELECT 1 FROM cards c JOIN users u ON u.id = c.user_id
          WHERE u.handle = $1 AND c.is_published`,
        [handle],
      );
      if (!rowCount) throw new NotFoundException('Card not found');
    }
    return rows.map((r) => ({ id: r.id, title: r.title, durationMinutes: r.duration_minutes }));
  }

  /** Atomic update of the three fixed durations; ids must belong to the owner. */
  async replaceOwned(ownerId: string, input: unknown): Promise<MeetingType[]> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    for (const key of Object.keys(input)) {
      if (key !== 'types') throw new BadRequestException(`Unknown field: ${key}`);
    }
    const types = (input as { types?: unknown }).types;
    if (!Array.isArray(types)) throw new BadRequestException('types must be an array');
    if (types.length !== 3) {
      throw new BadRequestException('Exactly the 30, 45 and 60 minute types are required');
    }

    const seen = new Set<number>();
    const parsed = types.map((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw new BadRequestException(`Type ${i} must be an object`);
      }
      const record = item as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!['id', 'durationMinutes', 'title', 'isActive'].includes(key)) {
          throw new BadRequestException(`Unknown field: ${key}`);
        }
      }
      const { id, durationMinutes, title, isActive } = record;
      if (durationMinutes !== 30 && durationMinutes !== 45 && durationMinutes !== 60) {
        throw new BadRequestException('Only 30, 45 and 60 minute meeting types are supported');
      }
      if (seen.has(durationMinutes)) {
        throw new BadRequestException(`Duplicate ${durationMinutes} minute type`);
      }
      seen.add(durationMinutes);
      if (id !== undefined && (typeof id !== 'string' || !UUID_RE.test(id))) {
        throw new BadRequestException(`Type ${i}: invalid id`);
      }
      const cleanTitle = title === undefined ? `${durationMinutes} Minute Meeting` : title;
      if (typeof cleanTitle !== 'string' || cleanTitle.trim() === '' || cleanTitle.length > MAX_TITLE) {
        throw new BadRequestException(`Type ${i}: title must be 1–${MAX_TITLE} characters`);
      }
      if (typeof isActive !== 'boolean') {
        throw new BadRequestException(`Type ${i}: isActive must be a boolean`);
      }
      return {
        id: id as string | undefined,
        durationMinutes,
        title: cleanTitle.trim(),
        isActive,
      };
    });

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      for (const type of parsed) {
        if (type.id) {
          const res = await client.query(
            `UPDATE meeting_types SET title = $1, is_active = $2
              WHERE id = $3 AND owner_id = $4 AND duration_minutes = $5`,
            [type.title, type.isActive, type.id, ownerId, type.durationMinutes],
          );
          if (!res.rowCount) throw new BadRequestException('Unknown meeting type');
        } else {
          const { rows } = await client.query<{ id: string }>(
            `SELECT id FROM meeting_types
              WHERE owner_id = $1 AND duration_minutes = $2
              ORDER BY created_at LIMIT 1`,
            [ownerId, type.durationMinutes],
          );
          if (rows[0]) {
            await client.query('UPDATE meeting_types SET title = $1, is_active = $2 WHERE id = $3', [
              type.title,
              type.isActive,
              rows[0].id,
            ]);
          } else {
            await client.query(
              `INSERT INTO meeting_types (owner_id, title, duration_minutes, is_active)
               VALUES ($1, $2, $3, $4)`,
              [ownerId, type.title, type.durationMinutes, type.isActive],
            );
          }
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return this.getOwned(ownerId);
  }
}
