import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { getRoleDefinitions, isSystemRole } from '@/services/roles.service';
import { hasWorkspacePermission } from '@/utils/auth/workspace-permissions';
import CoachesClient from './CoachesClient';

export default async function CoachesPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; view?: string; tab?: string }>;
}) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) {
    redirect('/login');
  }

  const isAdminOrOwner = context.membership?.role === 'admin' || context.membership?.role === 'owner';
  const canView = isAdminOrOwner
    || hasWorkspacePermission(context, 'manage_coaches')
    || hasWorkspacePermission(context, 'manage_members');

  if (!canView) {
    redirect('/dashboard');
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  const [{ data: invitations, error: invitationsError }, roleDefinitions] = await Promise.all([
    supabase
      .from('organization_invitations')
      .select('id, email, role, custom_role_title, permissions, created_at')
      .eq('organization_id', orgId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
    isAdminOrOwner ? getRoleDefinitions(orgId, supabase) : Promise.resolve([]),
  ]);

  if (invitationsError) {
    // Fallback if custom_role_title column doesn't exist yet on older schemas
    const retry = await supabase
      .from('organization_invitations')
      .select('id, email, role, permissions, created_at')
      .eq('organization_id', orgId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (retry.error) throw retry.error;
    const params = await searchParams;
    return (
      <CoachesClient
        initialInvitations={retry.data || []}
        customRoles={roleDefinitions.filter(role => !isSystemRole(role.code))}
        currentUserRole={context.membership?.role}
        currentUserId={context.membership?.id}
        openInvite={isAdminOrOwner && params.invite === '1'}
        initialFilter={params.tab === 'invitations' ? 'invitations' : params.view === 'coaches' ? 'coaches' : 'active'}
      />
    );
  }

  const params = await searchParams;

  return (
    <CoachesClient
      initialInvitations={invitations || []}
      customRoles={roleDefinitions.filter(role => !isSystemRole(role.code))}
      currentUserRole={context.membership?.role}
      currentUserId={context.membership?.id}
      openInvite={isAdminOrOwner && params.invite === '1'}
      initialFilter={params.tab === 'invitations' ? 'invitations' : params.view === 'coaches' ? 'coaches' : 'active'}
    />
  );
}
