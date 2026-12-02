import { useCallback, useState, type ReactNode } from 'react';
import { colors, radii, shadow } from './theme';
import { Btn, EmptyState, Icon, Panel, SectionTitle } from './ui';
import { cardUrl } from './router';
import { copyText } from './clipboard';
import { useAuth } from './auth';
import CardEditor from './CardEditor';

type TabKey =
  | 'my-card'
  | 'availability'
  | 'bookings'
  | 'leads'
  | 'analytics'
  | 'emails';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'my-card', label: 'My Card' },
  { key: 'availability', label: 'Availability' },
  { key: 'bookings', label: 'Bookings' },
  { key: 'leads', label: 'Leads' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'emails', label: 'Emails' },
];

function LogoMark() {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 32,
        height: 32,
        borderRadius: radii.sm,
        background: colors.primary,
        color: '#fff',
        fontWeight: 800,
        fontSize: 16,
      }}
    >
      M
    </span>
  );
}

/* -------------------------------------------------- placeholder tab panels */
/* Data-backed versions arrive with their stories (MZ-012…MZ-027); these
   mirror the reference layouts with honest empty states. */

function AvailabilityPanel({ timezone }: { timezone: string }) {
  return (
    <div style={{ display: 'grid', gap: '1.2rem' }}>
      <Panel>
        <SectionTitle icon="clock">Weekly hours</SectionTitle>
        <p style={{ color: colors.muted, fontSize: '0.9rem', margin: '0.4rem 0 1rem' }}>
          Times in {timezone}. Visitors see slots converted to their own timezone automatically.
        </p>
        <EmptyState
          icon="clock"
          message="The weekly hours editor arrives with the scheduling build — Mon–Fri, 09:00–18:00 to start."
        />
      </Panel>
      <Panel>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <SectionTitle icon="calendar">Meeting types</SectionTitle>
            <p style={{ color: colors.muted, fontSize: '0.9rem', marginTop: '0.35rem' }}>
              What visitors can book from your card.
            </p>
          </div>
          <Btn variant="outline" size="sm" disabled>
            <Icon name="plus" size={15} /> Add
          </Btn>
        </div>
        <div style={{ marginTop: '1rem' }}>
          <EmptyState icon="calendar" message="Meeting types (15/30/60 min) arrive with scheduling." />
        </div>
      </Panel>
    </div>
  );
}

function BookingsPanel() {
  const pill = (label: string, count: number, active = false) => (
    <span
      key={label}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.4rem',
        borderRadius: radii.pill,
        padding: '0.4rem 0.95rem',
        fontSize: '0.88rem',
        fontWeight: 600,
        background: active ? colors.primary : colors.surface,
        color: active ? '#fff' : colors.muted,
        border: `1px solid ${active ? colors.primary : colors.borderStrong}`,
      }}
    >
      {label} {count}
    </span>
  );
  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.6rem' }}>
        {pill('Upcoming', 0, true)}
        {pill('Past', 0)}
        {pill('Cancelled', 0)}
      </div>
      <EmptyState
        icon="calendarX"
        message="No upcoming meetings. Share your card link to fill your calendar."
      />
    </div>
  );
}

function LeadsPanel() {
  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ position: 'relative', flex: '1 1 18rem', maxWidth: '24rem' }}>
          <span
            style={{
              position: 'absolute',
              left: '0.7rem',
              top: '50%',
              transform: 'translateY(-50%)',
              color: colors.faint,
              display: 'inline-flex',
            }}
          >
            <Icon name="search" size={16} />
          </span>
          <input
            aria-label="Search leads"
            placeholder="Search name, email, note…"
            style={{
              width: '100%',
              padding: '0.55rem 0.7rem 0.55rem 2.2rem',
              border: `1px solid ${colors.borderStrong}`,
              borderRadius: radii.md,
              background: colors.surface,
            }}
          />
        </div>
        <span style={{ color: colors.muted, fontSize: '0.9rem' }}>0 of 0 leads</span>
      </div>
      <EmptyState
        icon="users"
        message="No leads yet. Every visitor who books or connects from your card shows up here."
      />
    </div>
  );
}

function AnalyticsPanel({ timezone }: { timezone: string }) {
  const stats: { icon: 'eye' | 'idCard' | 'calendar' | 'chart'; label: string; value: string }[] = [
    { icon: 'eye', label: 'Card views', value: '0' },
    { icon: 'idCard', label: 'Contact saves', value: '0' },
    { icon: 'calendar', label: 'Bookings', value: '0' },
    { icon: 'chart', label: 'View → booked', value: '0%' },
  ];
  return (
    <div style={{ display: 'grid', gap: '1.2rem' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Last 14 days · times bucketed in {timezone}
        </span>
        <span style={{ display: 'inline-flex', gap: '0.4rem' }}>
          <span
            style={{
              background: colors.primary,
              color: '#fff',
              borderRadius: radii.pill,
              padding: '0.25rem 0.8rem',
              fontSize: '0.82rem',
              fontWeight: 700,
            }}
          >
            14d
          </span>
          <span
            style={{
              border: `1px solid ${colors.borderStrong}`,
              color: colors.muted,
              borderRadius: radii.pill,
              padding: '0.25rem 0.8rem',
              fontSize: '0.82rem',
            }}
          >
            30d
          </span>
        </span>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(13rem, 1fr))',
          gap: '1rem',
        }}
      >
        {stats.map((s) => (
          <Panel key={s.label} style={{ padding: '1rem 1.1rem' }}>
            <p
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                color: colors.muted,
                fontSize: '0.85rem',
                marginBottom: '0.4rem',
              }}
            >
              <span style={{ color: colors.primary, display: 'inline-flex' }}>
                <Icon name={s.icon} size={15} />
              </span>
              {s.label}
            </p>
            <p style={{ fontSize: '1.9rem', fontWeight: 800, color: colors.text }}>{s.value}</p>
          </Panel>
        ))}
      </div>
      <Panel>
        <SectionTitle icon="chart">Traffic &amp; conversions</SectionTitle>
        <div style={{ marginTop: '1rem' }}>
          <EmptyState
            icon="chart"
            message="The views-and-bookings chart lights up once card events are tracked."
          />
        </div>
      </Panel>
    </div>
  );
}

function EmailsPanel() {
  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ fontSize: '1.25rem', color: colors.text }}>Emails sent</h2>
          <p style={{ color: colors.muted, fontSize: '0.9rem', marginTop: '0.25rem' }}>
            Every email Meetvora sent on your behalf — confirmations, alerts, cancellations.
          </p>
        </div>
        <div style={{ position: 'relative', flex: '1 1 14rem', maxWidth: '18rem' }}>
          <span
            style={{
              position: 'absolute',
              left: '0.7rem',
              top: '50%',
              transform: 'translateY(-50%)',
              color: colors.faint,
              display: 'inline-flex',
            }}
          >
            <Icon name="search" size={16} />
          </span>
          <input
            aria-label="Search emails"
            placeholder="Search emails"
            style={{
              width: '100%',
              padding: '0.55rem 0.7rem 0.55rem 2.2rem',
              border: `1px solid ${colors.borderStrong}`,
              borderRadius: radii.md,
              background: colors.surface,
            }}
          />
        </div>
      </div>
      <EmptyState
        icon="mail"
        message="No emails yet. Share your card — confirmations and alerts will show up here."
      />
    </div>
  );
}

/* --------------------------------------------------------------- dashboard */

export default function Dashboard() {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<TabKey>('my-card');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');

  const canonical = user ? cardUrl(user.handle) : '';

  const copyLink = useCallback(async () => {
    const ok = await copyText(canonical);
    setCopyState(ok ? 'copied' : 'error');
    window.setTimeout(() => setCopyState('idle'), 2000);
  }, [canonical]);

  const openCard = useCallback(() => {
    window.open(canonical, '_blank', 'noopener');
  }, [canonical]);

  const timezone = user?.timezone ?? 'Asia/Calcutta';

  function renderTab(): ReactNode {
    switch (tab) {
      case 'my-card':
        return <CardEditor />;
      case 'availability':
        return <AvailabilityPanel timezone={timezone} />;
      case 'bookings':
        return <BookingsPanel />;
      case 'leads':
        return <LeadsPanel />;
      case 'analytics':
        return <AnalyticsPanel timezone={timezone} />;
      case 'emails':
        return <EmailsPanel />;
    }
  }

  return (
    <div data-testid="dashboard-private" style={{ minHeight: '100vh', background: colors.subtle }}>
      {/* header */}
      <header
        style={{
          background: colors.surface,
          borderBottom: `1px solid ${colors.border}`,
          padding: '0.7rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '1rem',
          position: 'sticky',
          top: 0,
          zIndex: 10,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.55rem',
            fontWeight: 700,
            fontSize: '1.02rem',
            color: colors.text,
          }}
        >
          <LogoMark />
          <span className="hide-mobile">Meetvora</span>
        </span>

        {/* canonical URL pill */}
        <span
          className="hide-mobile"
          data-testid="card-url"
          title={canonical}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            marginLeft: 'auto',
            marginRight: 'auto',
            background: colors.subtle,
            border: `1px solid ${colors.border}`,
            borderRadius: radii.md,
            padding: '0.35rem 0.7rem',
            color: colors.muted,
            fontSize: '0.82rem',
            maxWidth: '22rem',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
          }}
        >
          {canonical}
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto' }}>
          <Btn
            variant="outline"
            size="sm"
            data-testid="copy-link"
            disabled={!canonical}
            onClick={() => void copyLink()}
          >
            <Icon name={copyState === 'copied' ? 'check' : 'copy'} size={15} />
            <span className="hide-mobile" role="status" aria-live="polite" data-testid="copy-feedback">
              {copyState === 'copied' ? 'Copied!' : copyState === 'error' ? 'Copy failed' : 'Copy link'}
            </span>
          </Btn>
          <Btn variant="outline" size="sm" data-testid="view-card" onClick={openCard}>
            <Icon name="external" size={15} />
            <span className="hide-mobile">View card</span>
          </Btn>
          <button
            type="button"
            data-testid="notifications-bell"
            aria-label="Notifications (none yet)"
            disabled
            title="Notifications arrive with the email/alerts build"
            style={{
              border: 'none',
              background: 'transparent',
              color: colors.faint,
              padding: '0.35rem',
              cursor: 'not-allowed',
              display: 'inline-flex',
              position: 'relative',
            }}
          >
            <Icon name="bell" size={19} />
          </button>
          <button
            type="button"
            data-testid="logout-button"
            aria-label="Sign out"
            onClick={() => void logout()}
            style={{
              border: 'none',
              background: 'transparent',
              color: colors.muted,
              padding: '0.35rem',
              cursor: 'pointer',
              display: 'inline-flex',
            }}
          >
            <Icon name="logout" size={19} />
          </button>
        </div>
      </header>

      {/* tabs */}
      <nav
        aria-label="Dashboard"
        style={{
          background: colors.tabBar,
          borderBottom: `1px solid ${colors.border}`,
          padding: '0.5rem 1.25rem',
        }}
      >
        <div
          role="tablist"
          aria-label="Dashboard sections"
          className="tab-scroll"
          style={{
            display: 'flex',
            gap: '0.3rem',
            maxWidth: '64rem',
            margin: '0 auto',
          }}
        >
          {TABS.map((t) => {
            const active = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`tab-${t.key}`}
                aria-selected={active}
                aria-controls={`panel-${t.key}`}
                data-testid={`tab-${t.key}`}
                onClick={() => setTab(t.key)}
                style={{
                  flex: '1 0 auto',
                  padding: '0.55rem 1rem',
                  borderRadius: radii.md,
                  border: active ? `1px solid ${colors.borderStrong}` : '1px solid transparent',
                  background: active ? colors.surface : 'transparent',
                  boxShadow: active ? shadow.card : 'none',
                  color: active ? colors.text : colors.muted,
                  fontWeight: active ? 700 : 500,
                  fontSize: '0.92rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* content */}
      <main
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        data-testid={`panel-${tab}`}
        style={{ maxWidth: '64rem', margin: '0 auto', padding: '1.5rem 1.25rem 3rem' }}
      >
        {renderTab()}
      </main>
    </div>
  );
}
