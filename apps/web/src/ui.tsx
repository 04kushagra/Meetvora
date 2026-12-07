import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { colors, radii, shadow } from './theme';

/* ------------------------------------------------------------------ icons */

const PATHS: Record<string, ReactNode> = {
  copy: (
    <>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 10 14" />
      <path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </>
  ),
  calendarX: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
      <path d="m10 14 4 4M14 14l-4 4" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  phone: (
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2z" />
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3A5 5 0 0 0 13.5 3.5l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3A5 5 0 0 0 10.5 20.5l1.7-1.7" />
    </>
  ),
  qr: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM20 14h1M14 20h3M20 17v4" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  download: (
    <>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </>
  ),
  check: <path d="m5 13 4 4L19 7" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.9" />
      <path d="M16 3.1a4 4 0 0 1 0 7.8" />
    </>
  ),
  idCard: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="M6 16c.7-1.5 1.8-2 3-2s2.3.5 3 2" />
      <path d="M15 9h4M15 13h4" />
    </>
  ),
  chart: (
    <>
      <path d="M3 3v18h18" />
      <path d="m7 14 4-4 3 3 5-6" />
    </>
  ),
  sparkle: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />,
  share: (
    <>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
    </>
  ),
};

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 18,
  ...rest
}: { name: IconName; size?: number } & React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}

/* ---------------------------------------------------------------- buttons */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'outline' | 'ghost';
  size?: 'sm' | 'md';
};

export function Btn({ variant = 'primary', size = 'md', style, ...rest }: BtnProps) {
  const base: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.4rem',
    fontWeight: 600,
    fontSize: size === 'sm' ? '0.85rem' : '0.95rem',
    padding: size === 'sm' ? '0.4rem 0.8rem' : '0.6rem 1.1rem',
    borderRadius: radii.md,
    border: '1px solid transparent',
    cursor: rest.disabled ? 'not-allowed' : 'pointer',
    transition: 'background 120ms ease, border-color 120ms ease',
    ...style,
  };
  const variants = {
    primary: { background: colors.primary, color: colors.onPrimary, borderColor: colors.primary },
    outline: {
      background: colors.surface,
      color: colors.text,
      borderColor: colors.borderStrong,
    },
    ghost: { background: 'transparent', color: colors.muted, borderColor: 'transparent' },
  } as const;
  return <button type="button" style={{ ...base, ...variants[variant] }} {...rest} />;
}

/* ----------------------------------------------------------------- fields */

export function Field({
  label,
  hint,
  ...rest
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label style={{ display: 'block', textAlign: 'left' }}>
      <span
        style={{
          display: 'block',
          fontSize: '0.85rem',
          fontWeight: 600,
          color: colors.text,
          marginBottom: '0.3rem',
        }}
      >
        {label}
      </span>
      <input
        style={{
          width: '100%',
          padding: '0.55rem 0.7rem',
          border: `1px solid ${colors.borderStrong}`,
          borderRadius: radii.sm,
          background: colors.surface,
        }}
        {...rest}
      />
      {hint && (
        <span style={{ display: 'block', fontSize: '0.78rem', color: colors.faint, marginTop: '0.2rem' }}>
          {hint}
        </span>
      )}
    </label>
  );
}

export function TextArea({
  label,
  ...rest
}: { label: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label style={{ display: 'block', textAlign: 'left' }}>
      <span
        style={{
          display: 'block',
          fontSize: '0.85rem',
          fontWeight: 600,
          color: colors.text,
          marginBottom: '0.3rem',
        }}
      >
        {label}
      </span>
      <textarea
        style={{
          width: '100%',
          padding: '0.55rem 0.7rem',
          border: `1px solid ${colors.borderStrong}`,
          borderRadius: radii.sm,
          background: colors.surface,
          resize: 'vertical',
          minHeight: '5rem',
        }}
        {...rest}
      />
    </label>
  );
}

/* ----------------------------------------------------------------- layout */

export function Panel({
  children,
  style,
  ...rest
}: { children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      style={{
        background: colors.surface,
        border: `1px solid ${colors.border}`,
        borderRadius: radii.lg,
        boxShadow: shadow.card,
        padding: '1.25rem',
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
}

export function SectionTitle({ children, icon }: { children: ReactNode; icon?: IconName }) {
  return (
    <h3
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.5rem',
        fontSize: '1.05rem',
        fontWeight: 700,
        color: colors.text,
        margin: 0,
      }}
    >
      {icon && <span style={{ color: colors.primary, display: 'inline-flex' }}><Icon name={icon} /></span>}
      {children}
    </h3>
  );
}

/** Initials avatar — orange rounded square like the reference card. */
export function Avatar({ name, size = 48, bg = colors.primary }: { name: string; size?: number; bg?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: radii.md,
        background: bg,
        color: '#fff',
        fontWeight: 700,
        fontSize: size * 0.38,
        flexShrink: 0,
      }}
    >
      {initials || '?'}
    </span>
  );
}

/** Dashed empty-state box matching the reference lists (bookings/leads/emails). */
export function EmptyState({ icon, message }: { icon: IconName; message: string }) {
  return (
    <div
      style={{
        border: `1px dashed ${colors.borderStrong}`,
        borderRadius: radii.lg,
        padding: '3rem 1.5rem',
        textAlign: 'center',
        color: colors.muted,
        background: colors.surface,
      }}
    >
      <span style={{ display: 'inline-flex', color: colors.faint, marginBottom: '0.6rem' }}>
        <Icon name={icon} size={34} />
      </span>
      <p style={{ fontSize: '0.95rem' }}>{message}</p>
    </div>
  );
}
