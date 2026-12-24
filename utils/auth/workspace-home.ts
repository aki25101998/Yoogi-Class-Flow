import type { OrganizationContext } from '@/types/organization';
import { hasWorkspacePermission } from './workspace-permissions';

export function canManageCoachAttendance(context: OrganizationContext | null | undefined) {
  return hasWorkspacePermission(context, 'manage_attendance') || hasWorkspacePermission(context, 'manage_schedule');
}

export function getCoachCheckinHref(context: OrganizationContext | null | undefined) {
  const role = context?.membership?.role;
  return canManageCoachAttendance(context) && (!context?.coach?.id || role === 'owner' || role === 'admin')
    ? '/coach-attendance' : '/my-checkin';
}
