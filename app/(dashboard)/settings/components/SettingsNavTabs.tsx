'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useDashboardContext } from '../../DashboardProvider';
import { getSettingsLinks } from '@/utils/auth/settings-navigation';

export function SettingsNavTabs() {
  const pathname = usePathname();
  const { context } = useDashboardContext();
  const tabs = getSettingsLinks(context);
  if (!tabs.length) return null;

  return (
    <nav aria-label="Cài đặt" style={{
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '6px',
      background: 'var(--surface)',
      border: '1px solid var(--border-light)',
      borderRadius: 'var(--radius-full)',
      boxShadow: 'var(--shadow-sm)',
      flexWrap: 'wrap',
      width: '100%',
      maxWidth: '100%',
      marginBottom: 'var(--space-2)'
    }}>
      {tabs.map((tab) => {
        const active = pathname === tab.route;
        return (
          <Link
            key={tab.route}
            href={tab.route}
            prefetch={false}
            aria-current={active ? 'page' : undefined}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 18px',
              borderRadius: 'var(--radius-full)',
              fontSize: '0.875rem',
              fontWeight: active ? 700 : 500,
              textDecoration: 'none',
              background: active ? 'var(--primary)' : 'transparent',
              color: active ? 'var(--text-on-primary)' : 'var(--text-secondary)',
              boxShadow: active ? 'var(--shadow-teal-glow)' : 'none',
              transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
              flexShrink: 0
            }}
          >
            <span 
              className="material-icons-round" 
              style={{ 
                fontSize: '18px',
                color: active ? '#ffffff' : 'var(--text-muted)'
              }}
            >
              {tab.icon}
            </span>
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

