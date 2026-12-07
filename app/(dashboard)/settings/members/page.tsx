import { createClient } from '@/utils/supabase/server';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { getRoleDefinitions, isSystemRole } from '@/services/roles.service';
import MembersClient from './MembersClient';
import { redirect } from 'next/navigation';

export default async function MembersPage({ searchParams }: { searchParams: Promise<{ invite?: string; view?: string }> }) {
  const context = await getCurrentOrganizationContext();
  
  if (!context || !context.organization) {
    redirect('/login');
  }

  // Ensure user has access
  const isAdminOrOwner = context.membership?.role === 'admin' || context.membership?.role === 'owner';
  const hasManageMembersPermission = context.permissions?.includes('manage_members');

  if (!isAdminOrOwner && !hasManageMembersPermission) {
    redirect('/dashboard');
  }

  const supabase = await createClient();

  const membersQuery = supabase
    .from('organization_members')
    .select('*, profiles(name, email)')
    .eq('organization_id', context.organization.id)
    .neq('status', 'removed')
    .order('created_at', { ascending: false });

  const invitationsQuery = supabase
    .from('organization_invitations')
    .select('*')
    .eq('organization_id', context.organization.id)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  const [{ data: members, error: membersError }, { data: invitations, error: invitationsError }, roleDefinitions] = await Promise.all([
    membersQuery,
    invitationsQuery,
    isAdminOrOwner ? getRoleDefinitions(context.organization.id, supabase) : [],
  ]);
  if (membersError || invitationsError) throw membersError ?? invitationsError;
  const params = await searchParams;

  return (
    <MembersClient 
      initialMembers={members || []}
      initialInvitations={invitations || []}
      customRoles={roleDefinitions.filter(role => !isSystemRole(role.code))}
      currentUserRole={context.membership?.role}
      currentUserId={context.membership?.id}
      openInvite={isAdminOrOwner && params.invite === '1'}
      showCoaches={params.view === 'coaches'}
    />
  );
}
