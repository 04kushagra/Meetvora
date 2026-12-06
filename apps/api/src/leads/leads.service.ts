import { BadRequestException, Injectable } from '@nestjs/common';
import { getPool } from '../db';

export type Lead = {
  id: string;
  name: string | null;
  email: string;
  source: string;
  firstSeenAt: string;
  lastSeenAt: string;
};

type LeadRow = {
  id: string;
  name: string | null;
  display_email: string;
  source: string;
  first_seen_at: Date;
  last_seen_at: Date;
};

const MAX_SEARCH = 100;

function parseSearch(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new BadRequestException('q must be a single string');
  const search = value.trim();
  if (search.length > MAX_SEARCH) {
    throw new BadRequestException(`q must be at most ${MAX_SEARCH} characters`);
  }
  return search;
}

@Injectable()
export class LeadsService {
  /**
   * Owner-scoped lead list (MZ-020). Identity always comes from the session;
   * leads only exist for identified contacts (anonymous events never create
   * rows here). The optional `q` filters name/email case-insensitively.
   */
  async listOwned(ownerId: string, search: unknown): Promise<Lead[]> {
    const q = parseSearch(search);
    const params: string[] = [ownerId];
    let where = 'owner_id = $1';
    if (q) {
      params.push(`%${q}%`);
      where +=
        ' AND (name ILIKE $2 OR display_email ILIKE $2 OR normalized_email ILIKE $2)';
    }
    const { rows } = await getPool().query<LeadRow>(
      `SELECT id, name, display_email, source, first_seen_at, last_seen_at
         FROM leads
        WHERE ${where}
        ORDER BY last_seen_at DESC, id`,
      params,
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.display_email,
      source: row.source,
      firstSeenAt: row.first_seen_at.toISOString(),
      lastSeenAt: row.last_seen_at.toISOString(),
    }));
  }
}
