import { redirect } from 'next/navigation';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { getOrganizationRoles } from '@/services/roles.service';
import RolesClient from './RolesClient';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';

export default async function RolesPage() {
  const context = await getCurrentOrganizationContext();

  if (!context || !context.organization) {
    redirect('/login');
  }

  if (!hasWorkspacePermission(context, 'manage_settings') && !hasWorkspacePermission(context, 'manage_members')) {
    redirect('/dashboard');
  }

  const roles = await getOrganizationRoles(context.organization.id);

  return (
    <RolesClient 
      roles={roles}
      currentUserRole={context.membership?.role}
    />
  );
}

