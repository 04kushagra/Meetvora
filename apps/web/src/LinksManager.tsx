import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
} from 'react';
import { colors, radii } from './theme';
import { Btn, Icon } from './ui';

type LinkItem = { id?: string; label: string; url: string };

const rowStyle: CSSProperties = {
  display: 'flex',
  gap: '0.5rem',
  alignItems: 'center',
  padding: '0.45rem 0.55rem',
};

const inputStyle: CSSProperties = {
  padding: '0.4rem 0.55rem',
  border: `1px solid ${colors.borderStrong}`,
  borderRadius: radii.sm,
  background: colors.surface,
};

const iconBtn: CSSProperties = {
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.muted,
  borderRadius: radii.sm,
  cursor: 'pointer',
  padding: '0.25rem 0.5rem',
  display: 'inline-flex',
  alignItems: 'center',
};

/**
 * Owner link editor (MZ-007): add/edit/remove plus drag-and-drop reordering,
 * with ▲/▼ buttons as the keyboard/AT alternative. Every change persists
 * through PUT /me/card/links (positions are stored server-side).
 */
export default function LinksManager() {
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ label: '', url: '' });
  const dragIndex = useRef<number | null>(null);
  // Monotonic sequence so a slower stale response never clobbers a newer one.
  const saveSeq = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    try {
      const res = await fetch('/api/v1/me/card', { credentials: 'include' });
      if (!res.ok) throw new Error(`load failed: ${res.status}`);
      const data: { card?: { links?: LinkItem[] } } = await res.json();
      setLinks(data.card?.links ?? []);
    } catch {
      setLoadFailed(true);
      setError('Could not load links.');
    } finally {
      setLoading(false);
    }
  }, []);

  const save = useCallback(async (next: LinkItem[]) => {
    const seq = ++saveSeq.current;
    const res = await fetch('/api/v1/me/card/links', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(next.map(({ id, label, url }) => ({ id, label, url }))),
    });
    if (seq !== saveSeq.current) return; // a newer save owns the state
    if (!res.ok) {
      let message = 'Could not save links.';
      try {
        const data: { message?: unknown } = await res.json();
        if (typeof data?.message === 'string' && data.message) message = data.message;
      } catch {
        // non-JSON body: keep generic message
      }
      setError(message);
      return;
    }
    const data: { links: LinkItem[] } = await res.json();
    setError(null);
    setLinks(data.links);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function move(from: number, to: number) {
    if (to < 0 || to >= links.length || from === to) return;
    const next = [...links];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setLinks(next); // optimistic; save() reconciles with server order
    void save(next);
  }

  function remove(index: number) {
    const next = links.filter((_, i) => i !== index);
    setLinks(next);
    void save(next);
  }

  function commitEdit(index: number, field: 'label' | 'url', value: string) {
    const next = links.map((l, i) => (i === index ? { ...l, [field]: value } : l));
    setLinks(next);
    void save(next);
  }

  function addLink(event: FormEvent) {
    event.preventDefault();
    if (!draft.label.trim() || !draft.url.trim()) return;
    const next = [...links, { label: draft.label.trim(), url: draft.url.trim() }];
    setDraft({ label: '', url: '' });
    setLinks(next);
    void save(next);
  }

  function onDrop(target: number) {
    const from = dragIndex.current;
    dragIndex.current = null;
    if (from !== null) move(from, target);
  }

  function onDragStart(index: number) {
    return (event: DragEvent<HTMLLIElement>) => {
      dragIndex.current = index;
      event.dataTransfer.effectAllowed = 'move';
    };
  }

  if (loading) return <p data-testid="links-loading" style={{ color: colors.muted }}>Loading links…</p>;

  if (loadFailed) {
    return (
      <section data-testid="links-manager" style={{ textAlign: 'left' }}>
        <h3 style={{ fontSize: '1rem', color: colors.text, margin: 0 }}>Links (socials, portfolios)</h3>
        <p role="alert" data-testid="links-error" style={{ color: colors.danger, fontSize: '0.88rem' }}>
          {error}
        </p>
        <Btn variant="outline" size="sm" data-testid="links-retry" onClick={() => void load()}>
          Try again
        </Btn>
      </section>
    );
  }

  return (
    <section data-testid="links-manager" style={{ textAlign: 'left' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          marginBottom: '0.35rem',
        }}
      >
        <div>
          <h3 style={{ fontSize: '1rem', color: colors.text, margin: 0 }}>
            Links (socials, portfolios)
          </h3>
          <p style={{ color: colors.muted, fontSize: '0.83rem', margin: '0.2rem 0 0' }}>
            Drag to reorder, or use the ▲/▼ buttons (keyboard accessible).
          </p>
        </div>
      </div>
      {error && (
        <p role="alert" data-testid="links-error" style={{ color: colors.danger, fontSize: '0.88rem' }}>
          {error}
        </p>
      )}
      {links.length === 0 && (
        <p data-testid="links-empty" style={{ color: colors.muted, fontSize: '0.85rem', margin: '0.4rem 0 0.6rem' }}>
          No links yet. Add your first link below — it appears on your public card.
        </p>
      )}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {links.map((link, i) => (
          <li
            key={link.id ?? `new-${i}`}
            data-testid="link-item"
            draggable
            onDragStart={onDragStart(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => onDrop(i)}
            style={{
              ...rowStyle,
              border: `1px solid ${colors.border}`,
              borderRadius: radii.md,
              marginBottom: '0.4rem',
              background: colors.surface,
            }}
          >
            <span aria-hidden="true" style={{ cursor: 'grab', color: colors.faint }}>
              ⠿
            </span>
            <input
              aria-label={`Link ${i + 1} label`}
              data-testid="link-label"
              style={{ ...inputStyle, flex: '0 1 10rem' }}
              value={link.label}
              onBlur={(e) => e.target.value !== link.label && commitEdit(i, 'label', e.target.value)}
              onChange={(e) => setLinks(links.map((l, j) => (j === i ? { ...l, label: e.target.value } : l)))}
            />
            <input
              aria-label={`Link ${i + 1} URL`}
              data-testid="link-url"
              style={{ ...inputStyle, flex: '1 1 16rem' }}
              value={link.url}
              onBlur={(e) => e.target.value !== link.url && commitEdit(i, 'url', e.target.value)}
              onChange={(e) => setLinks(links.map((l, j) => (j === i ? { ...l, url: e.target.value } : l)))}
            />
            <button
              type="button"
              data-testid="link-up"
              aria-label={`Move ${link.label} up`}
              style={iconBtn}
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
            >
              ▲
            </button>
            <button
              type="button"
              data-testid="link-down"
              aria-label={`Move ${link.label} down`}
              style={iconBtn}
              disabled={i === links.length - 1}
              onClick={() => move(i, i + 1)}
            >
              ▼
            </button>
            <button
              type="button"
              data-testid="link-remove"
              aria-label={`Remove ${link.label}`}
              style={{ ...iconBtn, color: colors.danger }}
              onClick={() => remove(i)}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={addLink} data-testid="link-add-form" style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
        <input
          aria-label="New link label"
          data-testid="new-link-label"
          placeholder="Label"
          style={{ ...inputStyle, flex: '0 1 10rem' }}
          value={draft.label}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
        <input
          aria-label="New link URL"
          data-testid="new-link-url"
          placeholder="https://…"
          style={{ ...inputStyle, flex: '1 1 14rem' }}
          value={draft.url}
          onChange={(e) => setDraft({ ...draft, url: e.target.value })}
        />
        <Btn type="submit" data-testid="link-add" size="sm">
          <Icon name="plus" size={14} /> Add
        </Btn>
      </form>
    </section>
  );
}
