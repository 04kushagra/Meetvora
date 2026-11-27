import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
} from 'react';

type LinkItem = { id?: string; label: string; url: string };

const rowStyle: CSSProperties = {
  display: 'flex',
  gap: '0.4rem',
  alignItems: 'center',
  padding: '0.35rem 0',
};

const inputStyle: CSSProperties = { padding: '0.35rem', border: '1px solid #ccc', borderRadius: '4px' };

const iconBtn: CSSProperties = {
  border: '1px solid #ccc',
  background: '#fff',
  borderRadius: '4px',
  cursor: 'pointer',
  padding: '0.2rem 0.45rem',
};

/**
 * Owner link editor (MZ-007): add/edit/remove plus drag-and-drop reordering,
 * with ▲/▼ buttons as the keyboard/AT alternative. Every change persists
 * through PUT /me/card/links (positions are stored server-side).
 */
export default function LinksManager() {
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ label: '', url: '' });
  const dragIndex = useRef<number | null>(null);
  // Monotonic sequence so a slower stale response never clobbers a newer one.
  const saveSeq = useRef(0);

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
    fetch('/api/v1/me/card', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: { card?: { links?: LinkItem[] } }) => setLinks(data.card?.links ?? []))
      .catch(() => setError('Could not load links.'))
      .finally(() => setLoading(false));
  }, []);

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

  if (loading) return <p data-testid="links-loading">Loading links…</p>;

  return (
    <section data-testid="links-manager" style={{ marginTop: '1.5rem', textAlign: 'left' }}>
      <h3>Social links</h3>
      <p style={{ color: '#555', fontSize: '0.85rem' }}>
        Drag to reorder, or use the ▲/▼ buttons (keyboard accessible).
      </p>
      {error && (
        <p role="alert" data-testid="links-error" style={{ color: '#b00020' }}>
          {error}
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
            style={{ ...rowStyle, border: '1px dashed #ddd', borderRadius: '4px', marginBottom: '0.3rem' }}
          >
            <span aria-hidden="true" style={{ cursor: 'grab', color: '#999' }}>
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
              style={{ ...iconBtn, color: '#b00020' }}
              onClick={() => remove(i)}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={addLink} data-testid="link-add-form" style={{ display: 'flex', gap: '0.4rem', marginTop: '0.5rem' }}>
        <input
          aria-label="New link label"
          data-testid="new-link-label"
          placeholder="Label"
          style={inputStyle}
          value={draft.label}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
        <input
          aria-label="New link URL"
          data-testid="new-link-url"
          placeholder="https://…"
          style={inputStyle}
          value={draft.url}
          onChange={(e) => setDraft({ ...draft, url: e.target.value })}
        />
        <button type="submit" data-testid="link-add" style={{ ...iconBtn, background: '#1a73e8', color: '#fff' }}>
          Add
        </button>
      </form>
    </section>
  );
}
