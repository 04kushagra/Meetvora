import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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

/** Public analytics event types (MZ-021). Booking events are server-owned. */
const PUBLIC_EVENT_TYPES = new Set(['card_view', 'card_save', 'link_click']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Fixed-window public event limit per client/handle; generous enough for real cards. */
const EVENT_WINDOW_MS = 60_000;
const EVENT_LIMIT = 120;
const EVENT_BUCKET_SWEEP = 1_000;

const MAX_LINKS = 20;
const MAX_LABEL = 80;
const MAX_URL = 2048;
const LINK_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);
/** Display name bound lives on users (MZ-006 extension for the reference editor). */
const MAX_NAME = 120;
/** Public handle rules (MZ-010); mirrors the users.handle_format DB constraint. */
const HANDLE_RE = /^[a-z0-9][a-z0-9_-]{2,29}$/;
const RESERVED_HANDLES = new Set([
  'admin',
  'api',
  'login',
  'dashboard',
  'settings',
  'auth',
  'logout',
  'signup',
  'cards',
  'public',
  'me',
  'health',
  'www',
  'app',
  'static',
  'assets',
]);
/** The eight predefined card themes (MZ-008); mirrored in database/migrations/0002 and web themes.ts. */
const CARD_THEME_KEYS = [
  'graphite',
  'paper',
  'forest',
  'plum',
  'ocean',
  'midnight',
  'sand',
  'coral',
] as const;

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
  /** In-memory fixed-window counters for anonymous public events. */
  private readonly eventBuckets = new Map<string, { count: number; resetAt: number }>();

  private consumeEventAllowance(key: string): boolean {
    const now = Date.now();
    if (this.eventBuckets.size > EVENT_BUCKET_SWEEP) {
      for (const [bucketKey, bucket] of this.eventBuckets) {
        if (bucket.resetAt <= now) this.eventBuckets.delete(bucketKey);
      }
    }
    const bucket = this.eventBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.eventBuckets.set(key, { count: 1, resetAt: now + EVENT_WINDOW_MS });
      return true;
    }
    if (bucket.count >= EVENT_LIMIT) return false;
    bucket.count += 1;
    return true;
  }

  /** Owner's card (auto-creates an empty one so GET never fails for a valid owner). */
  async getOwnedCard(ownerId: string): Promise<Record<string, unknown>> {
    const pool = getPool();
    await pool.query('INSERT INTO cards (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [
      ownerId,
    ]);
    const { rows } = await pool.query<CardRow>(`${CARD_SELECT} WHERE c.user_id = $1`, [ownerId]);
    if (!rows[0]) throw new NotFoundException('Card not found');
    return { ...toOwnedCard(rows[0]), links: await this.getOwnedLinks(rows[0].id) };
  }

  /** Owner's links in stable stored order. */
  private async getOwnedLinks(cardId: string): Promise<Record<string, unknown>[]> {
    const { rows } = await getPool().query(
      'SELECT id, label, url FROM card_links WHERE card_id = $1 ORDER BY position, id',
      [cardId],
    );
    return rows;
  }

  /** Apply a partial, whitelisted update with length/URL validation (MZ-006/MZ-008). */
  async patchCard(ownerId: string, input: unknown): Promise<Record<string, unknown>> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    const entries = Object.entries(input as Record<string, unknown>);

    // displayName + handle live on users; themeKey and the rest on cards.
    let displayName: string | undefined;
    let handle: string | undefined;
    const cardSets: { column: string; value: unknown }[] = [];
    for (const [key, value] of entries) {
      if (key === 'handle') {
        if (value === null) throw new BadRequestException('handle cannot be null');
        if (typeof value !== 'string') throw new BadRequestException('handle must be a string');
        const normalized = value.trim().toLowerCase();
        if (!HANDLE_RE.test(normalized)) {
          throw new BadRequestException(
            'Handle must be 3–30 characters: lowercase letters, numbers, hyphen or underscore, starting with a letter or number',
          );
        }
        if (RESERVED_HANDLES.has(normalized)) {
          throw new BadRequestException('That handle is reserved');
        }
        handle = normalized;
        continue;
      }
      if (key === 'displayName') {
        if (value === null) throw new BadRequestException('displayName cannot be null');
        if (typeof value !== 'string') throw new BadRequestException('displayName must be a string');
        const trimmed = value.trim();
        if (!trimmed) throw new BadRequestException('displayName must not be empty');
        if (trimmed.length > MAX_NAME) {
          throw new BadRequestException(`displayName must be at most ${MAX_NAME} characters`);
        }
        displayName = trimmed;
        continue;
      }
      if (key === 'themeKey') {
        if (value === null) throw new BadRequestException('themeKey cannot be null');
        if (typeof value !== 'string' || !(CARD_THEME_KEYS as readonly string[]).includes(value)) {
          throw new BadRequestException('Unknown theme');
        }
        cardSets.push({ column: 'theme_key', value });
        continue;
      }
      if (!ALLOWED_FIELDS.has(key)) throw new BadRequestException(`Unknown field: ${key}`);
      if (value === null) {
        if (!NULLABLE.has(key)) throw new BadRequestException(`${key} cannot be null`);
        cardSets.push({ column: toSnake(key), value: null });
        continue;
      }
      if (typeof value !== 'string') throw new BadRequestException(`${key} must be a string`);
      if (value.length > MAX_LENGTHS[key]) {
        throw new BadRequestException(`${key} must be at most ${MAX_LENGTHS[key]} characters`);
      }
      if (URL_FIELDS.has(key) && value !== '' && !isHttpUrl(value)) {
        throw new BadRequestException(`${key} must be an http(s) URL`);
      }
      cardSets.push({ column: toSnake(key), value });
    }

    if (displayName !== undefined || handle !== undefined || cardSets.length > 0) {
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        if (displayName !== undefined || handle !== undefined) {
          const values: unknown[] = [];
          const sets: string[] = [];
          if (displayName !== undefined) {
            values.push(displayName);
            sets.push(`display_name = $${values.length}`);
          }
          if (handle !== undefined) {
            values.push(handle);
            sets.push(`handle = $${values.length}`);
          }
          values.push(ownerId);
          const users = await client.query(
            `UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length}`,
            values,
          );
          if (!users.rowCount) throw new NotFoundException('User not found');
        }
        if (cardSets.length > 0) {
          const values: unknown[] = [ownerId];
          const sets = cardSets.map((s) => {
            values.push(s.value);
            return `${s.column} = $${values.length}`;
          });
          const result = await client.query(
            `UPDATE cards SET ${sets.join(', ')}, updated_at = now()
              WHERE user_id = $1
              RETURNING id`,
            values,
          );
          if (!result.rowCount) throw new NotFoundException('Card not found');
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        if (handle !== undefined && (err as { code?: string }).code === '23505') {
          throw new ConflictException('That handle is already taken');
        }
        throw err;
      } finally {
        client.release();
      }
    }
    return this.getOwnedCard(ownerId);
  }

  /**
   * Atomically replace the owner's whole link collection (MZ-007):
   * add (no id), edit/reorder (id present, array order → position), remove (omitted).
   * Runs in one transaction; foreign ids abort with 400 and change nothing.
   */
  async replaceLinks(ownerId: string, input: unknown): Promise<Record<string, unknown>[]> {
    if (!Array.isArray(input)) throw new BadRequestException('Body must be an array of links');
    if (input.length > MAX_LINKS) {
      throw new BadRequestException(`At most ${MAX_LINKS} links are allowed`);
    }
    const items = input.map((item, i) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw new BadRequestException(`Link ${i} must be an object`);
      }
      const record = item as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (key !== 'id' && key !== 'label' && key !== 'url') {
          throw new BadRequestException(`Unknown field: ${key}`);
        }
      }
      const { id, label, url } = record;
      if (id !== undefined && (typeof id !== 'string' || id === '')) {
        throw new BadRequestException(`Link ${i}: invalid id`);
      }
      if (typeof label !== 'string' || label.trim() === '') {
        throw new BadRequestException(`Link ${i}: label is required`);
      }
      if (label.length > MAX_LABEL) {
        throw new BadRequestException(`Link ${i}: label must be at most ${MAX_LABEL} characters`);
      }
      if (typeof url !== 'string' || url === '') {
        throw new BadRequestException(`Link ${i}: URL is required`);
      }
      if (url.length > MAX_URL) {
        throw new BadRequestException(`Link ${i}: URL must be at most ${MAX_URL} characters`);
      }
      if (!isAllowedLinkUrl(url)) {
        throw new BadRequestException(`Link ${i}: URL must be http(s), mailto or tel`);
      }
      return { id: id as string | undefined, label, url };
    });

    const pool = getPool();
    await pool.query('INSERT INTO cards (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [
      ownerId,
    ]);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: cardRows } = await client.query<{ id: string }>(
        'SELECT id FROM cards WHERE user_id = $1',
        [ownerId],
      );
      const cardId = cardRows[0].id;
      const { rows: existing } = await client.query<{ id: string }>(
        'SELECT id FROM card_links WHERE card_id = $1',
        [cardId],
      );
      const existingIds = new Set(existing.map((r) => r.id));
      const kept: string[] = [];
      for (const item of items) {
        if (!item.id) continue;
        if (!existingIds.has(item.id)) {
          throw new BadRequestException('Unknown link id');
        }
        kept.push(item.id);
      }
      await client.query('DELETE FROM card_links WHERE card_id = $1 AND NOT (id = ANY($2::uuid[]))', [
        cardId,
        kept,
      ]);
      for (const [i, item] of items.entries()) {
        if (item.id) {
          await client.query(
            'UPDATE card_links SET label = $1, url = $2, position = $3 WHERE id = $4 AND card_id = $5',
            [item.label, item.url, i, item.id, cardId],
          );
        } else {
          await client.query(
            'INSERT INTO card_links (card_id, label, url, position) VALUES ($1, $2, $3, $4)',
            [cardId, item.label, item.url, i],
          );
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    const { rows } = await getPool().query(
      `SELECT cl.id, cl.label, cl.url
         FROM card_links cl
         JOIN cards c ON c.id = cl.card_id
        WHERE c.user_id = $1
        ORDER BY cl.position, cl.id`,
      [ownerId],
    );
    return rows;
  }

  /** Public card by handle; unpublished or unknown → 404. */
  /**
   * Record an anonymous public engagement event (MZ-009: card_save only).
   * Public clients may never write booking events; MZ-021 extends this set.
   */
  /**
   * Anonymous public analytics (MZ-021): card_view, card_save and link_click.
   * Identity is always resolved from the published handle; link ids must
   * belong to that card. Booking events are written server-side only.
   */
  async recordPublicEvent(handle: string, input: unknown, clientKey: string): Promise<void> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    for (const key of Object.keys(input)) {
      if (key !== 'type' && key !== 'linkId') {
        throw new BadRequestException(`Unknown field: ${key}`);
      }
    }
    const { type, linkId } = input as { type?: unknown; linkId?: unknown };
    if (typeof type !== 'string' || !PUBLIC_EVENT_TYPES.has(type)) {
      throw new BadRequestException('Unsupported event type');
    }
    if (linkId !== undefined) {
      if (type !== 'link_click') {
        throw new BadRequestException('linkId is only valid for link_click');
      }
      if (typeof linkId !== 'string' || !UUID_RE.test(linkId)) {
        throw new BadRequestException('linkId must be a UUID');
      }
    }
    if (type === 'link_click' && linkId === undefined) {
      throw new BadRequestException('linkId is required for link_click');
    }

    const { rows } = await getPool().query<{ card_id: string; owner_id: string }>(
      `SELECT c.id AS card_id, c.user_id AS owner_id
         FROM cards c JOIN users u ON u.id = c.user_id
        WHERE u.handle = $1 AND c.is_published`,
      [handle],
    );
    if (!rows[0]) throw new NotFoundException('Card not found');
    const card = rows[0];

    if (linkId !== undefined) {
      const { rows: links } = await getPool().query(
        'SELECT id FROM card_links WHERE id = $1 AND card_id = $2',
        [linkId, card.card_id],
      );
      if (!links[0]) throw new BadRequestException('linkId does not belong to this card');
    }

    if (!this.consumeEventAllowance(`${clientKey}|${handle}`)) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'RATE_LIMITED',
          message: 'Too many analytics events. Please retry shortly.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await getPool().query(
      `INSERT INTO activity_events (owner_id, card_id, link_id, event_type)
       VALUES ($1, $2, $3, $4)`,
      [card.owner_id, card.card_id, linkId ?? null, type],
    );
  }

  async getPublicCard(handle: string): Promise<Record<string, unknown>> {
    const { rows } = await getPool().query<CardRow>(
      `${CARD_SELECT} WHERE u.handle = $1 AND c.is_published`,
      [handle],
    );
    if (!rows[0]) throw new NotFoundException('Card not found');
    const { rows: links } = await getPool().query(
      'SELECT id, label, url FROM card_links WHERE card_id = $1 ORDER BY position, id',
      [rows[0].id],
    );
    return { ...toPublicCard(rows[0]), links };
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

function isAllowedLinkUrl(value: string): boolean {
  try {
    return LINK_SCHEMES.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

function toSnake(camel: string): string {
  return camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}
