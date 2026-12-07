import type { OrganizationContext } from '@/types/organization';

export function hasWorkspacePermission(context: OrganizationContext | null | undefined, permission: string): boolean {
  const member = context?.membership;
  return member?.status === 'active' && (
    member.role === 'owner' || member.role === 'admin' || context?.permissions.includes(permission) === true
  );
}
