'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useDashboardContext } from '../../DashboardProvider';
import { getSettingsLinks } from '@/utils/auth/settings-navigation';
import { NavigationLink } from '@/app/components/ui/NavigationLink';
import styles from './SettingsNavTabs.module.css';

export function SettingsNavTabs() {
  const pathname = usePathname();
  const { context } = useDashboardContext();
  const tabs = getSettingsLinks(context);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    const container = nav.current;
    const active = container?.querySelector('[aria-current="page"]');
    if (!container || !active || container.scrollWidth <= container.clientWidth) return;
    const tabBounds = active.getBoundingClientRect();
    const bounds = container.getBoundingClientRect();
    if (tabBounds.left < bounds.left || tabBounds.right > bounds.right) {
      container.scrollLeft += tabBounds.left - bounds.left - (bounds.width - tabBounds.width) / 2;
    }
  }, [pathname]);

  if (!tabs.length) return null;

  return (
    <nav ref={nav} aria-label="Cài đặt" className={styles.tabs}>
      {tabs.map(tab => (
        <NavigationLink key={tab.route} href={tab.route} prefetch={false} className={styles.tab}
          aria-current={pathname === tab.route ? 'page' : undefined}>
          <span aria-hidden="true" className={`material-icons-round ${styles.icon}`}>{tab.icon}</span>
          <span>{tab.label}</span>
        </NavigationLink>
      ))}
    </nav>
  );
}
