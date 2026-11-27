import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';

/** Editable card fields (MZ-006). Theme belongs to MZ-008; publish toggle to MZ-009. */
const MAX_LENGTHS: Record<string, number> = {
  headline: 120,
  company: 120,
  bio: 500,
  phone: 40,
  location: 120,
  website: 2048,
  avatarUrl: 2048,
};
/** Nullable (clearable) fields — everything else must be a non-null string. */
const NULLABLE = new Set(['phone', 'website', 'avatarUrl']);
/** Fields validated as absolute http(s) URLs when non-empty. */
const URL_FIELDS = new Set(['website', 'avatarUrl']);
const ALLOWED_FIELDS = new Set(Object.keys(MAX_LENGTHS));

const CARD_SELECT = `
  SELECT c.id, c.headline, c.company, c.bio, c.phone, c.website, c.location,
         c.avatar_url, c.theme_key, c.is_published, u.handle, u.display_name
    FROM cards c
    JOIN users u ON u.id = c.user_id`;

interface CardRow {
  id: string;
  headline: string;
  company: string;
  bio: string;
  phone: string | null;
  website: string | null;
  location: string | null;
  avatar_url: string | null;
  theme_key: string;
  is_published: boolean;
  handle: string;
  display_name: string;
}

function toOwnedCard(row: CardRow): Record<string, unknown> {
  return {
    id: row.id,
    headline: row.headline,
    company: row.company,
    bio: row.bio,
    phone: row.phone,
    website: row.website,
    location: row.location,
    avatarUrl: row.avatar_url,
    themeKey: row.theme_key,
    isPublished: row.is_published,
    handle: row.handle,
    displayName: row.display_name,
  };
}

/** Public-safe projection: owner email/id/session data must never appear. */
function toPublicCard(row: CardRow): Record<string, unknown> {
  return {
    handle: row.handle,
    displayName: row.display_name,
    headline: row.headline,
    company: row.company,
    bio: row.bio,
    phone: row.phone,
    website: row.website,
    location: row.location,
    avatarUrl: row.avatar_url,
    themeKey: row.theme_key,
  };
}

@Injectable()
export class CardService {
  /** Owner's card (auto-creates an empty one so GET never fails for a valid owner). */
  async getOwnedCard(ownerId: string): Promise<Record<string, unknown>> {
    const pool = getPool();
    await pool.query('INSERT INTO cards (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [
      ownerId,
    ]);
    const { rows } = await pool.query<CardRow>(`${CARD_SELECT} WHERE c.user_id = $1`, [ownerId]);
    if (!rows[0]) throw new NotFoundException('Card not found');
    return toOwnedCard(rows[0]);
  }

  /** Apply a partial, whitelisted update with length/URL validation. */
  async patchCard(ownerId: string, input: unknown): Promise<Record<string, unknown>> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    const entries = Object.entries(input as Record<string, unknown>);
    for (const [key, value] of entries) {
      if (!ALLOWED_FIELDS.has(key)) throw new BadRequestException(`Unknown field: ${key}`);
      if (value === null) {
        if (!NULLABLE.has(key)) throw new BadRequestException(`${key} cannot be null`);
        continue;
      }
      if (typeof value !== 'string') throw new BadRequestException(`${key} must be a string`);
      if (value.length > MAX_LENGTHS[key]) {
        throw new BadRequestException(`${key} must be at most ${MAX_LENGTHS[key]} characters`);
      }
      if (URL_FIELDS.has(key) && value !== '' && !isHttpUrl(value)) {
        throw new BadRequestException(`${key} must be an http(s) URL`);
      }
    }

    if (entries.length > 0) {
      const sets: string[] = [];
      const values: unknown[] = [ownerId];
      for (const [key, value] of entries) {
        values.push(value);
        sets.push(`${toSnake(key)} = $${values.length}`);
      }
      const result = await getPool().query(
        `UPDATE cards SET ${sets.join(', ')}, updated_at = now()
          WHERE user_id = $1
          RETURNING id`,
        values,
      );
      if (!result.rowCount) throw new NotFoundException('Card not found');
    }
    return this.getOwnedCard(ownerId);
  }

  /** Public card by handle; unpublished or unknown → 404. */
  async getPublicCard(handle: string): Promise<Record<string, unknown>> {
    const { rows } = await getPool().query<CardRow>(
      `${CARD_SELECT} WHERE u.handle = $1 AND c.is_published`,
      [handle],
    );
    if (!rows[0]) throw new NotFoundException('Card not found');
    return toPublicCard(rows[0]);
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function toSnake(camel: string): string {
  return camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}
