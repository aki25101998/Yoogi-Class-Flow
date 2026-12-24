import WorkspaceHome from './WorkspaceHome';
import { DEFAULT_TIMEZONE } from '@/utils/date';

export default function DashboardPage() {
  const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'full', timeZone: DEFAULT_TIMEZONE }).format(new Date());
  return <WorkspaceHome date={date} />;
}
