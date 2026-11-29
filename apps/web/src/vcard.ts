/**
 * vCard 3.0 builder for the public card save action (MZ-009).
 * Pure string output so the browser can download it as a .vcf file.
 */
export type VCardCard = {
  handle: string;
  displayName: string;
  headline?: string | null;
  company?: string | null;
  bio?: string | null;
  phone?: string | null;
  website?: string | null;
  location?: string | null;
  links?: { label: string; url: string }[];
};

/** Escape vCard text values (RFC 2426 §4). */
function esc(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/** Fold content lines at 75 characters with CRLF + space continuation. */
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  if (rest) parts.push(` ${rest}`);
  return parts.join('\r\n');
}

export function buildVCard(card: VCardCard): string {
  const name = esc(card.displayName.trim() || card.handle);
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${name};;;;`, `FN:${name}`];
  if (card.company?.trim()) lines.push(`ORG:${esc(card.company.trim())}`);
  if (card.headline?.trim()) lines.push(`TITLE:${esc(card.headline.trim())}`);
  if (card.phone?.trim()) lines.push(`TEL;TYPE=CELL:${esc(card.phone.trim())}`);
  if (card.website?.trim()) lines.push(`URL:${esc(card.website.trim())}`);
  if (card.location?.trim()) lines.push(`ADR;TYPE=WORK:;;${esc(card.location.trim())};;;;`);
  if (card.bio?.trim()) lines.push(`NOTE:${esc(card.bio.trim())}`);
  for (const link of card.links ?? []) {
    if (link.url.trim()) lines.push(`URL:${esc(link.url.trim())}`);
  }
  lines.push('END:VCARD');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
