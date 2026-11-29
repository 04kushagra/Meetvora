import { useEffect, useState } from 'react';
import { colors, radii, shadow } from './theme';
import { Avatar, Btn, Icon, Panel } from './ui';
import { cardUrl, navigate } from './router';
import { useAuth } from './auth';

type PublicLink = { label: string; url: string };
type DemoCard = {
  displayName: string;
  headline: string | null;
  company: string | null;
  bio: string | null;
  phone: string | null;
  website: string | null;
  location: string | null;
  links: PublicLink[];
};

const FALLBACK_CARD: DemoCard = {
  displayName: 'Priya',
  headline: 'Product Designer & Founder',
  company: 'Meetvora Labs',
  bio: 'Designing delightful meeting experiences. Available for consultations.',
  phone: '+91-9876543210',
  website: 'https://meetvora.example',
  location: 'Mumbai, India',
  links: [],
};

const FEATURES = [
  {
    icon: 'qr' as const,
    title: 'Digital card, one link',
    body: 'A brandable card with your contacts, socials and a QR code. Scan it at events, drop the link in your email signature.',
  },
  {
    icon: 'calendar' as const,
    title: 'Booking built in',
    body: 'Visitors pick a meeting type and a slot straight from your card. Availability rules and timezone-aware conflict checks keep your calendar safe.',
  },
  {
    icon: 'users' as const,
    title: 'Leads stay with you',
    body: 'Every booking, save and connect is captured as a lead — with views, saves and conversion in your analytics tab.',
  },
];

const STEPS = [
  { title: 'Create your card', body: 'Add your details, links and pick a theme. Takes two minutes.' },
  { title: 'Set your hours', body: 'Weekly availability and meeting types — 15-min intro, 30-min demo, your call.' },
  { title: 'Share one link', body: 'People see who you are, save your contact and book time. You get the lead.' },
];

function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: radii.sm,
        background: colors.primary,
        color: '#fff',
        fontWeight: 800,
        fontSize: size * 0.5,
      }}
    >
      M
    </span>
  );
}

/** Reference hero demo card (dark) with live-ish Priya data. */
function DemoCard({ card }: { card: DemoCard }) {
  const row = (icon: 'phone' | 'globe' | 'pin', text: string) => (
    <p
      key={icon}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.55rem',
        color: colors.onDark,
        fontSize: '0.92rem',
        margin: '0.45rem 0',
      }}
    >
      <span style={{ color: '#ff7a45', display: 'inline-flex' }}>
        <Icon name={icon} size={16} />
      </span>
      {text}
    </p>
  );
  return (
    <div
      data-testid="demo-card"
      style={{
        background: colors.dark,
        color: colors.onDark,
        borderRadius: radii.xl,
        padding: '1.6rem',
        boxShadow: shadow.pop,
        textAlign: 'left',
        maxWidth: '26rem',
      }}
    >
      <div style={{ display: 'flex', gap: '0.9rem', alignItems: 'center' }}>
        <Avatar name={card.displayName} size={52} />
        <div>
          <p style={{ fontWeight: 700, fontSize: '1.15rem' }}>{card.displayName}</p>
          <p style={{ color: colors.onDarkMuted, fontSize: '0.9rem' }}>
            {card.headline ?? 'Add your headline'}
          </p>
          {card.company && (
            <p style={{ color: colors.onDarkMuted, fontSize: '0.85rem' }}>{card.company}</p>
          )}
        </div>
      </div>
      {card.bio && (
        <p style={{ color: colors.onDarkMuted, fontSize: '0.9rem', margin: '0.9rem 0 0.6rem' }}>
          {card.bio}
        </p>
      )}
      <div style={{ margin: '0.4rem 0 0.8rem' }}>
        {card.phone && row('phone', card.phone)}
        {card.website && row('globe', card.website.replace(/^https?:\/\//, ''))}
        {card.location && row('pin', card.location)}
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        {card.links.slice(0, 4).map((l) => (
          <span
            key={l.url}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              background: colors.darkSoft,
              border: '1px solid #3a3a3f',
              borderRadius: radii.pill,
              padding: '0.3rem 0.75rem',
              fontSize: '0.82rem',
              color: colors.onDark,
            }}
          >
            <Icon name="link" size={13} /> {l.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function SlotStrip() {
  const chip = (label: string, time: string, active = false) => (
    <span
      key={time}
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        minWidth: '4.4rem',
        padding: '0.4rem 0.5rem',
        borderRadius: radii.md,
        border: `1px solid ${active ? colors.primary : colors.border}`,
        background: active ? colors.primary : colors.surface,
        color: active ? '#fff' : colors.muted,
        fontSize: '0.72rem',
        lineHeight: 1.3,
      }}
    >
      <span>{label}</span>
      <strong style={{ fontSize: '0.85rem', color: active ? '#fff' : colors.text }}>{time}</strong>
    </span>
  );
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.7rem',
        background: colors.surface,
        border: `1px solid ${colors.border}`,
        borderRadius: radii.lg,
        boxShadow: shadow.card,
        padding: '0.8rem 1rem',
        maxWidth: '26rem',
        marginTop: '0.9rem',
        textAlign: 'left',
      }}
    >
      <span style={{ color: colors.primary, display: 'inline-flex' }}>
        <Icon name="calendar" />
      </span>
      <strong style={{ fontSize: '0.9rem', color: colors.text, maxWidth: '6.5rem' }}>
        15-min Intro Call
      </strong>
      <span style={{ display: 'flex', gap: '0.45rem', marginLeft: 'auto' }}>
        {chip('Tue', '10:00')}
        {chip('Tue', '10:15', true)}
        {chip('Tue', '11:00')}
      </span>
    </div>
  );
}

/** Public landing page (reference: docs/images screenshots 1–2). */
export default function Landing() {
  const { status } = useAuth();
  const [card, setCard] = useState<DemoCard>(FALLBACK_CARD);

  useEffect(() => {
    fetch('/api/v1/public/cards/priya')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { card?: (Omit<DemoCard, 'links'> & { links?: PublicLink[] }) | null } | null) => {
        if (data?.card) setCard({ ...FALLBACK_CARD, ...data.card, links: data.card.links ?? [] });
      })
      .catch(() => {
        /* offline demo: keep fallback copy */
      });
  }, []);

  const authenticated = status === 'authenticated';

  return (
    <div data-testid="landing" style={{ background: colors.surface }}>
      {/* header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '1rem 1.5rem',
          maxWidth: '70rem',
          margin: '0 auto',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem', fontWeight: 700 }}>
          <LogoMark />
          Meetvora
        </span>
        <Btn
          variant="outline"
          size="sm"
          data-testid="nav-signin"
          onClick={() => navigate(authenticated ? '/dashboard' : '/login')}
        >
          {authenticated ? 'Open dashboard' : 'Sign in'}
        </Btn>
      </header>

      {/* hero */}
      <section
        style={{
          background: colors.cream,
          borderTop: `1px solid ${colors.border}`,
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <div
          style={{
            maxWidth: '70rem',
            margin: '0 auto',
            padding: '4rem 1.5rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(19rem, 1fr))',
            gap: '3rem',
            alignItems: 'center',
          }}
        >
          <div style={{ textAlign: 'left' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                background: colors.primarySoft,
                color: colors.primary,
                border: '1px solid #f6d5c4',
                borderRadius: radii.pill,
                padding: '0.35rem 0.85rem',
                fontSize: '0.82rem',
                fontWeight: 600,
              }}
            >
              <Icon name="sparkle" size={14} /> Business card + scheduling, merged
            </span>
            <h1
              data-testid="landing-title"
              style={{
                fontSize: 'clamp(2.4rem, 5vw, 3.6rem)',
                lineHeight: 1.06,
                letterSpacing: '-0.02em',
                margin: '1.1rem 0 1rem',
                color: colors.text,
              }}
            >
              Your card is your
              <br />
              booking page.
            </h1>
            <p style={{ color: colors.muted, fontSize: '1.08rem', lineHeight: 1.6, maxWidth: '30rem' }}>
              Meetvora turns a digital business card into a live scheduling page — share who you
              are, let prospects pick a slot, and keep every lead. One link does it all.
            </p>
            <div style={{ display: 'flex', gap: '0.8rem', marginTop: '1.8rem', flexWrap: 'wrap' }}>
              <Btn data-testid="cta-create" onClick={() => navigate('/login')}>
                Create your free link <Icon name="chevronRight" size={16} />
              </Btn>
              <Btn variant="outline" data-testid="cta-demo" onClick={() => navigate('/cards/priya')}>
                <Icon name="eye" size={16} /> See a live demo card
              </Btn>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <DemoCard card={card} />
            <SlotStrip />
          </div>
        </div>
      </section>

      {/* three products */}
      <section style={{ maxWidth: '70rem', margin: '0 auto', padding: '3.5rem 1.5rem' }}>
        <h2 style={{ fontSize: '1.7rem', color: colors.text }}>Three products, one link</h2>
        <p style={{ color: colors.muted, marginTop: '0.5rem', fontSize: '1rem' }}>
          What used to need separate identity and scheduling tools is now a single page.
        </p>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(16rem, 1fr))',
            gap: '1.2rem',
            marginTop: '1.6rem',
          }}
        >
          {FEATURES.map((f) => (
            <Panel key={f.title} style={{ textAlign: 'left' }}>
              <span
                style={{
                  display: 'inline-flex',
                  padding: '0.6rem',
                  borderRadius: radii.md,
                  background: colors.primarySoft,
                  color: colors.primary,
                  marginBottom: '0.9rem',
                }}
              >
                <Icon name={f.icon} size={22} />
              </span>
              <h3 style={{ fontSize: '1.08rem', color: colors.text, marginBottom: '0.5rem' }}>
                {f.title}
              </h3>
              <p style={{ color: colors.muted, fontSize: '0.93rem', lineHeight: 1.6 }}>{f.body}</p>
            </Panel>
          ))}
        </div>
      </section>

      {/* steps */}
      <section
        style={{
          background: colors.subtle,
          borderTop: `1px solid ${colors.border}`,
        }}
      >
        <div style={{ maxWidth: '70rem', margin: '0 auto', padding: '3.5rem 1.5rem' }}>
          <h2 style={{ fontSize: '1.7rem', color: colors.text }}>Live in three steps</h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(16rem, 1fr))',
              gap: '1.2rem',
              marginTop: '1.6rem',
            }}
          >
            {STEPS.map((s, i) => (
              <Panel key={s.title} style={{ textAlign: 'left' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    background: colors.primary,
                    color: '#fff',
                    fontWeight: 700,
                    marginBottom: '0.9rem',
                  }}
                >
                  {i + 1}
                </span>
                <h3 style={{ fontSize: '1.05rem', color: colors.text, marginBottom: '0.4rem' }}>
                  {s.title}
                </h3>
                <p style={{ color: colors.muted, fontSize: '0.93rem', lineHeight: 1.6 }}>{s.body}</p>
              </Panel>
            ))}
          </div>
        </div>
      </section>

      <footer
        style={{
          padding: '1.4rem 1.5rem',
          textAlign: 'center',
          color: colors.faint,
          fontSize: '0.85rem',
          borderTop: `1px solid ${colors.border}`,
        }}
      >
        Meetvora demo · your card lives at{' '}
        <span style={{ color: colors.muted }}>{cardUrl('priya')}</span>
      </footer>
    </div>
  );
}
