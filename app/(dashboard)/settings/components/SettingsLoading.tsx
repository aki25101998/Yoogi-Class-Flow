import { LoadingSkeleton } from '@/app/components/ui/LoadingSkeleton';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { SettingsNavTabs } from './SettingsNavTabs';

export function SettingsLoading({ title = 'Cài đặt', label = 'Đang tải cài đặt…' }: { title?: string; label?: string }) {
  return (
    <div className="flex-col gap-6">
      <PageHeader title={title} />
      <SettingsNavTabs />
      <LoadingSkeleton label={label} showHeader={false} />
    </div>
  );
}
