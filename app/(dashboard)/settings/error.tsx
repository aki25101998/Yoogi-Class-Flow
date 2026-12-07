'use client';

import { SettingsNavTabs } from './components/SettingsNavTabs';
import DashboardError from '../error';

export default function SettingsError(props: Parameters<typeof DashboardError>[0]) {
  return (
    <div className="flex-col gap-6">
      <SettingsNavTabs />
      <DashboardError {...props} />
    </div>
  );
}
