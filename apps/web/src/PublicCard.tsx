import { useCallback, useEffect, useRef, useState } from 'react';
import { colors, radii, shadow } from './theme';
import { Avatar, Btn, Icon } from './ui';
import { themeByKey } from './themes';
import { cardUrl, navigate } from './router';
import { buildVCard } from './vcard';
import { copyText } from './clipboard';
import BookingSlots from './BookingSlots';

type PublicLink = { id: string; label: string; url: string };
type PublicCardData = {
  handle: string;
  displayName: string;
  headline: string | null;
  company: string | null;
  bio: string | null;
  phone: string | null;
  website: string | null;
  location: string | null;
  avatarUrl: string | null;
  themeKey: string;
  links: PublicLink[];
};

/**
 * Public card page (MZ-009 read view + MZ-011 share action):
 * renders the saved theme and offers a share control that works on
 * mobile (Web Share API) and desktop (clipboard fallback).
 */
export default function PublicCard({ handle }: { handle: string }) {
  const [card, setCard] = useState<PublicCardData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [reloadKey, setReloadKey] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const viewedCards = useRef(new Set<string>());

  const trackEvent = useCallback(
    (payload: { type: 'card_view' | 'card_save' | 'link_click'; linkId?: string }) => {
      if (!card) return;
      void fetch(`/api/v1/public/cards/${encodeURIComponent(card.handle)}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify(payload),
      }).catch(() => {
        // Analytics must never block the visitor's action.
      });
    },
    [card],
  );

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    fetch(`/api/v1/public/cards/${encodeURIComponent(handle)}`)
      .then((res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`card request failed: ${res.status}`);
        return res.json() as Promise<{ card?: PublicCardData }>;
      })
      .then((data) => {
        if (cancelled) return;
        if (data?.card) {
          setCard(data.card);
          setStatus('ready');
        } else {
          setStatus('missing');
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [handle, reloadKey]);

  useEffect(() => {
    if (!card || viewedCards.current.has(card.handle)) return;
    viewedCards.current.add(card.handle);
    trackEvent({ type: 'card_view' });
  }, [card, trackEvent]);

  const canonical = cardUrl(handle);

  const share = useCallback(async () => {
    const payload = { title: card?.displayName ?? 'Meetvora card', url: canonical };
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share(payload);
        return;
      }
      if (!(await copyText(canonical))) throw new Error('copy failed');
      setFeedback('Link copied!');
    } catch {
      setFeedback('Could not share — copy the link manually.');
    }
    window.setTimeout(() => setFeedback(null), 2000);
  }, [canonical, card]);

  /** Download a vCard and track the anonymous card_save event (MZ-009). */
  const saveContact = useCallback(() => {
    if (!card) return;
    const blob = new Blob([buildVCard(card)], { type: 'text/vcard;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = `${card.handle}.vcf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);

    trackEvent({ type: 'card_save' });

    setFeedback('Contact saved');
    window.setTimeout(() => setFeedback(null), 2000);
  }, [card, trackEvent]);

  if (status === 'loading') {
    return (
      <main
        data-testid="public-card-loading"
        style={{ padding: '4rem 1.5rem', textAlign: 'center', color: colors.muted }}
      >
        Loading card…
      </main>
    );
  }

  if (status === 'error') {
    return (
      <main data-testid="public-card-error" style={{ padding: '4rem 1.5rem', textAlign: 'center' }}>
        <h1 style={{ color: colors.text }}>Couldn’t load this card</h1>
        <p style={{ color: colors.muted, margin: '0.8rem 0 1.5rem' }}>
          The server or your connection may be unavailable. Nothing was changed.
        </p>
        <Btn
          variant="outline"
          data-testid="public-card-retry"
          onClick={() => setReloadKey((key) => key + 1)}
        >
          Try again
        </Btn>
      </main>
    );
  }

  if (status === 'missing' || !card) {
    return (
      <main data-testid="card-not-found" style={{ padding: '4rem 1.5rem', textAlign: 'center' }}>
        <h1 style={{ color: colors.text }}>Card not found</h1>
        <p style={{ color: colors.muted, margin: '0.8rem 0 1.5rem' }}>
          This handle doesn’t exist or the card isn’t published.
        </p>
        <Btn variant="outline" data-testid="back-to-home" onClick={() => navigate('/')}>
          Back to home
        </Btn>
      </main>
    );
  }

  const theme = themeByKey(card.themeKey);
  const contact = [
    card.phone ? ({ icon: 'phone' as const, text: card.phone, href: `tel:${card.phone}` } as const) : null,
    card.website
      ? ({ icon: 'globe' as const, text: card.website.replace(/^https?:\/\//, ''), href: card.website } as const)
      : null,
    card.location ? ({ icon: 'pin' as const, text: card.location, href: null } as const) : null,
  ].filter((c): c is NonNullable<typeof c> => c !== null);

  return (
    <main
      data-testid="public-card"
      data-theme={card.themeKey}
      style={{
        minHeight: '100vh',
        background: theme.bg,
        color: theme.text,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '3rem 1.25rem',
        transition: 'background 160ms ease',
      }}
    >
      <div style={{ width: '100%', maxWidth: '30rem', textAlign: 'center' }}>
        <div
          style={{
            background: theme.surface,
            border: `1px solid ${theme.border}`,
            borderRadius: radii.xl,
            boxShadow: shadow.pop,
            padding: '1.8rem 1.6rem',
            textAlign: 'left',
          }}
        >
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
            <Avatar name={card.displayName} size={58} bg={theme.accent} />
            <div style={{ minWidth: 0 }}>
              <h1 style={{ fontSize: '1.35rem', margin: 0, color: theme.text }}>
                {card.displayName}
              </h1>
              <p style={{ color: theme.muted, fontSize: '0.95rem' }}>
                {card.headline ?? 'Add your headline'}
              </p>
              {card.company && (
                <p style={{ color: theme.muted, fontSize: '0.88rem' }}>{card.company}</p>
              )}
            </div>
          </div>

          {card.bio && (
            <p style={{ color: theme.muted, fontSize: '0.95rem', lineHeight: 1.6, margin: '1rem 0 0' }}>
              {card.bio}
            </p>
          )}

          <div style={{ margin: '1.1rem 0 0.4rem' }}>
            {contact.map(({ icon, text, href }) => {
              const body = (
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.6rem',
                    color: theme.text,
                    fontSize: '0.95rem',
                    padding: '0.3rem 0',
                  }}
                >
                  <span style={{ color: theme.accent, display: 'inline-flex' }}>
                    <Icon name={icon} size={17} />
                  </span>
                  {text}
                </span>
              );
              return href ? (
                <a key={icon} href={href} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                  {body}
                </a>
              ) : (
                <span key={icon}>{body}</span>
              );
            })}
          </div>

          {card.links.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.9rem' }}>
              {card.links.map((l) => (
                <a
                  key={l.id}
                  href={l.url}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="public-link"
                  onClick={() => trackEvent({ type: 'link_click', linkId: l.id })}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    background: theme.bg,
                    border: `1px solid ${theme.border}`,
                    color: theme.text,
                    borderRadius: radii.pill,
                    padding: '0.42rem 0.9rem',
                    fontSize: '0.86rem',
                    textDecoration: 'none',
                  }}
                >
                  <Icon name="link" size={14} /> {l.label}
                </a>
              ))}
            </div>
          )}
        </div>

        {/* MZ-014 timezone-correct slot picker (booking submission: MZ-015) */}
        <BookingSlots handle={card.handle} theme={theme} />

        {/* MZ-009 save contact + MZ-011 share (mobile + desktop) */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: '0.7rem',
            marginTop: '1.3rem',
          }}
        >
          <Btn
            data-testid="save-contact"
            onClick={saveContact}
            style={{
              background: theme.surface,
              borderColor: theme.border,
              color: theme.text,
            }}
          >
            <Icon name="download" size={16} /> Save contact
          </Btn>
          <Btn
            data-testid="share-card"
            onClick={() => void share()}
            style={{ background: theme.accent, borderColor: theme.accent }}
          >
            <Icon name="share" size={16} /> Share card
          </Btn>
        </div>
        {feedback && (
          <p
            role="status"
            data-testid="share-feedback"
            style={{ color: theme.accent, fontSize: '0.88rem', marginTop: '0.7rem' }}
          >
            {feedback}
          </p>
        )}

        <p style={{ marginTop: '2.2rem', fontSize: '0.82rem', color: theme.muted }}>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            style={{ color: theme.accent, textDecoration: 'none' }}
          >
            ← Made with Meetvora
          </a>
        </p>
      </div>
    </main>
  );
}
