import type { OrganizationContext } from '@/types/organization';
import { hasWorkspacePermission } from './workspace-permissions';

const settingsLinks = [
  { label: 'Trung tâm', icon: 'apartment', route: '/settings', permissions: ['manage_settings'] },
  { label: 'Đội ngũ', icon: 'manage_accounts', route: '/settings/members', permissions: ['manage_members'] },
  { label: 'Vai trò & quyền', icon: 'admin_panel_settings', route: '/settings/roles', permissions: ['manage_settings', 'manage_members'] },
  { label: 'Danh mục thu chi', icon: 'category', route: '/settings/finance-categories', permissions: ['manage_settings'] },
  { label: 'Cấp đai', icon: 'military_tech', route: '/settings/belts', permissions: ['manage_settings'] },
  { label: 'Lịch sử phiên bản', icon: 'history', route: '/settings/version-history', permissions: ['manage_settings'] },
  { label: 'Quản trị dữ liệu', icon: 'storage', route: '/settings/data', permissions: [] },
];

export function getSettingsLinks(context: OrganizationContext | null | undefined) {
  const role = context?.membership?.role;
  const isAdmin = context?.membership?.status === 'active' && (role === 'owner' || role === 'admin');
  return settingsLinks.filter(link => isAdmin || link.permissions.some(permission => hasWorkspacePermission(context, permission)));
}
