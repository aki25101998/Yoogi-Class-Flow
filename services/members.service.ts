import { createClient } from '@/utils/supabase/server';
import { OrganizationRole } from '@/types/organization';
import { getCurrentOrganizationContext } from './organization.service';
import { getAppUrl } from '@/utils/app-url';
import { getCoachPermissions, getRoleDefinitions, permissionsForAssignedRole } from './roles.service';

async function resolveMembershipPermissions(
  orgId: string,
  supabase: Awaited<ReturnType<typeof createClient>>,
  role: OrganizationRole,
  customTitle?: string,
  customPermissions?: string[],
) {
  try {
    if (customPermissions) return getCoachPermissions(role, customPermissions);
    return permissionsForAssignedRole(await getRoleDefinitions(orgId, supabase), role, customTitle);
  } catch (error) {
    console.error('Could not resolve membership permissions:', error);
    return null;
  }
}

export async function inviteMember(
  email: string, 
  role: OrganizationRole,
  customRoleTitle?: string,
  customPermissions?: string[],
  targetCoachId?: string
): Promise<{ success: boolean; error?: string; invitationCreated?: boolean; invitationUrl?: string; invitationId?: string; expiresAt?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated or no organization context' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Permission denied: Only admin or owner can invite members' };
  }
  if (role === 'owner' || (role === 'admin' && context.membership.role !== 'owner')) {
    return { success: false, error: 'Chỉ Chủ trung tâm có thể mời Quản trị viên.' };
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
    return { success: false, error: 'Địa chỉ email không hợp lệ.' };
  }

  const supabase = await createClient();

  if (targetCoachId) {
    const { data: targetCoach, error: targetErr } = await supabase
      .from('coaches')
      .select('id, organization_members!inner(id, role, profiles(id, auth_user_id, email))')
      .eq('id', targetCoachId)
      .eq('organization_id', context.organization.id)
      .maybeSingle();
    if (targetErr || !targetCoach) {
      return { success: false, error: 'Không tìm thấy hồ sơ HLV cần liên kết trong trung tâm.' };
    }
    const targetMember: any = Array.isArray(targetCoach.organization_members)
      ? targetCoach.organization_members[0]
      : targetCoach.organization_members;
    const targetProfile: any = targetMember?.profiles
      ? (Array.isArray(targetMember.profiles) ? targetMember.profiles[0] : targetMember.profiles)
      : null;
    if (targetProfile?.auth_user_id) {
      return { success: false, error: 'HLV này đã có tài khoản đăng nhập rồi.' };
    }

    const { data: existingTargetInvite } = await supabase
      .from('organization_invitations')
      .select('id, email')
      .eq('organization_id', context.organization.id)
      .eq('target_coach_id', targetCoachId)
      .eq('status', 'pending')
      .maybeSingle();

    if (existingTargetInvite) {
      return {
        success: false,
        error: `HLV này đang có lời mời chờ cho ${existingTargetInvite.email}. Hãy thu hồi lời mời cũ trước khi tạo mới.`,
      };
    }
  }

  // Check if already a member
  const { data: existingProfile } = await supabase.from('profiles').select('id').eq('email', normalizedEmail).maybeSingle();
  if (existingProfile) {
    const { data: existingMember } = await supabase.from('organization_members')
      .select('id')
      .eq('organization_id', context.organization.id)
      .eq('user_id', existingProfile.id)
      .eq('status', 'active')
      .maybeSingle();
    if (existingMember) {
      return { success: false, error: 'Người dùng này đã là thành viên của tổ chức.' };
    }
  }

  // Check if invitation already exists and pending
  const { data: existingInvite } = await supabase.from('organization_invitations')
    .select('id')
    .eq('organization_id', context.organization.id)
    .eq('email', normalizedEmail)
    .eq('status', 'pending')
    .maybeSingle();

  if (existingInvite) {
    return { success: false, error: 'Lời mời cho email này đã tồn tại và đang chờ xử lý.' };
  }

  const assigned = await resolveMembershipPermissions(context.organization.id, supabase, role, customRoleTitle, customPermissions);
  if (!assigned) return { success: false, error: 'Không áp dụng được quyền cho vai trò này. Hãy tải lại và thử lại.' };
  let permissions = assigned;

  const trimmedTitle = customRoleTitle?.trim() || '';
  permissions = permissions.filter(p => !p.startsWith('title:'));
  if (trimmedTitle) {
    permissions.push(`title:${trimmedTitle}`);
  }

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7); // 7 days expiration

  const invitePayload: Record<string, any> = {
    organization_id: context.organization.id,
    email: normalizedEmail,
    role,
    permissions,
    custom_role_title: trimmedTitle,
    invited_by: context.profile.id,
    status: 'pending',
    expires_at: expiresAt.toISOString(),
    ...(targetCoachId ? { target_coach_id: targetCoachId } : {}),
  };

  let { data: newInvite, error } = await supabase.from('organization_invitations').insert([invitePayload]).select().single();

  // If column custom_role_title doesn't exist yet, retry without it
  if (error && (error.code === '42703' || error.message?.includes('custom_role_title'))) {
    delete invitePayload.custom_role_title;
    const retry = await supabase.from('organization_invitations').insert([invitePayload]).select().single();
    newInvite = retry.data;
    error = retry.error;
  }

  if (error) {
    return { success: false, error: error.message };
  }

  // Generate invitation URL (link-first flow — no email sent)
  const appUrl = getAppUrl();
  const invitationUrl = `${appUrl}/invite/${newInvite.id}`;

  return {
    success: true,
    invitationCreated: true,
    invitationUrl,
    invitationId: newInvite.id,
    expiresAt: expiresAt.toISOString()
  };
}

export async function resendInvitation(invitationId: string): Promise<{ success: boolean; error?: string; emailSent?: boolean }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated or no organization context' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Permission denied: Only admin or owner can resend invitations' };
  }

  const supabase = await createClient();

  // Fetch pending invitation
  const { data: invite } = await supabase.from('organization_invitations')
    .select('*')
    .eq('id', invitationId)
    .eq('organization_id', context.organization.id)
    .eq('status', 'pending')
    .single();

  if (!invite) {
    return { success: false, error: 'Không tìm thấy lời mời đang chờ.' };
  }

  if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
    return { success: false, error: 'Lời mời đã hết hạn, không thể gửi lại.' };
  }

  const roleLabels: Record<string, string> = {
    owner: 'Chủ tổ chức',
    admin: 'Quản trị viên',
    head_coach: 'HLV trưởng',
    assistant_coach: 'HLV phụ'
  };
  const roleLabel = roleLabels[invite.role] || invite.role;
  
  const appUrl = getAppUrl();
  const invitationUrl = `${appUrl}/invite/${invite.id}`;

  const { sendInvitationEmail } = await import('./email.service');
  const emailResult = await sendInvitationEmail({
    to: invite.email,
    organizationName: context.organization.name || 'Tổ chức',
    roleLabel,
    invitationUrl
  });

  if (!emailResult.success) {
    return { success: false, error: 'Gửi lại email thất bại. Vui lòng thử lại sau.' };
  }

  return { success: true, emailSent: true };
}

export async function revokeInvitation(invitationId: string): Promise<{ success: boolean; error?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Permission denied' };
  }

  const supabase = await createClient();
  const { error } = await supabase.from('organization_invitations')
    .update({ status: 'revoked' })
    .eq('id', invitationId)
    .eq('organization_id', context.organization.id);

  if (error) return { success: false, error: error.message };
  return { success: true };
}

export async function removeMember(memberId: string): Promise<{ success: boolean; error?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Permission denied' };
  }

  if (context.membership.id === memberId) {
    return { success: false, error: 'Không thể tự xóa bản thân khỏi tổ chức bằng cách này.' };
  }

  const supabase = await createClient();

  const { data: targetMember, error: fetchError } = await supabase
    .from('organization_members')
    .select('role')
    .eq('id', memberId)
    .eq('organization_id', context.organization.id)
    .single();

  if (fetchError || !targetMember) {
    return { success: false, error: 'Không tìm thấy thành viên.' };
  }
  if (targetMember.role === 'owner') {
    return { success: false, error: 'Không thể xóa Chủ trung tâm khỏi tổ chức.' };
  }

  const { error } = await supabase.from('organization_members')
    .update({ status: 'removed' })
    .eq('id', memberId)
    .eq('organization_id', context.organization.id);

  if (error) return { success: false, error: error.message };

  await supabase.from('coaches')
    .update({ status: 'inactive' })
    .eq('organization_member_id', memberId)
    .eq('organization_id', context.organization.id);

  return { success: true };
}

export async function suspendMember(memberId: string): Promise<{ success: boolean; error?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') return { success: false, error: 'Permission denied' };
  if (context.membership.id === memberId) return { success: false, error: 'Không thể tự đình chỉ bản thân.' };

  const supabase = await createClient();

  const { data: targetMember, error: fetchError } = await supabase
    .from('organization_members')
    .select('role')
    .eq('id', memberId)
    .eq('organization_id', context.organization.id)
    .single();

  if (fetchError || !targetMember) {
    return { success: false, error: 'Không tìm thấy thành viên.' };
  }
  if (targetMember.role === 'owner') {
    return { success: false, error: 'Không thể đình chỉ Chủ trung tâm.' };
  }

  const { error } = await supabase.from('organization_members')
    .update({ status: 'suspended' })
    .eq('id', memberId)
    .eq('organization_id', context.organization.id);

  if (error) return { success: false, error: error.message };
  await supabase.from('coaches')
    .update({ status: 'inactive' })
    .eq('organization_member_id', memberId)
    .eq('organization_id', context.organization.id);
  return { success: true };
}

export async function reactivateMember(memberId: string): Promise<{ success: boolean; error?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated' };
  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') return { success: false, error: 'Permission denied' };

  const supabase = await createClient();
  const { error } = await supabase.from('organization_members')
    .update({ status: 'active' })
    .eq('id', memberId)
    .eq('organization_id', context.organization.id);

  if (error) return { success: false, error: error.message };
  await supabase.from('coaches')
    .update({ status: 'active' })
    .eq('organization_member_id', memberId)
    .eq('organization_id', context.organization.id);
  return { success: true };
}

export async function changeRole(
  memberId: string, 
  newRole: OrganizationRole,
  customRoleTitle?: string,
  customPermissions?: string[]
): Promise<{ success: boolean; error?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated' };
  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') return { success: false, error: 'Permission denied' };
  if (context.membership.id === memberId) return { success: false, error: 'Không thể tự thay đổi vai trò của bản thân.' };
  if (newRole === 'owner') return { success: false, error: 'Hãy dùng chức năng chuyển quyền sở hữu để đổi Chủ trung tâm.' };
  if (newRole === 'admin' && context.membership.role !== 'owner') {
    return { success: false, error: 'Chỉ Chủ trung tâm có thể chỉ định Quản trị viên.' };
  }

  const supabase = await createClient();
  
  // Fetch target member to check their current role
  const { data: targetMember, error: fetchError } = await supabase
    .from('organization_members')
    .select('role')
    .eq('id', memberId)
    .eq('organization_id', context.organization.id)
    .single();

  if (fetchError || !targetMember) {
    return { success: false, error: 'Không tìm thấy thành viên.' };
  }

  // Prevent Admin from changing Owner's role
  if (targetMember.role === 'owner') {
    return { success: false, error: 'Hãy dùng chức năng chuyển quyền sở hữu để đổi vai trò Chủ trung tâm.' };
  }

  const assigned = await resolveMembershipPermissions(context.organization.id, supabase, newRole, customRoleTitle, customPermissions);
  if (!assigned) return { success: false, error: 'Không áp dụng được quyền cho vai trò này. Hãy tải lại và thử lại.' };
  let permissions = assigned;

  const trimmedTitle = customRoleTitle?.trim() || '';
  permissions = permissions.filter(p => !p.startsWith('title:'));
  if (trimmedTitle) {
    permissions.push(`title:${trimmedTitle}`);
  }

  // Update organization_members with dual storage support
  const memberPayload: Record<string, any> = {
    role: newRole,
    permissions,
    custom_role_title: trimmedTitle
  };

  let { error: updateError } = await supabase
    .from('organization_members')
    .update(memberPayload)
    .eq('id', memberId)
    .eq('organization_id', context.organization.id);

  // If custom_role_title column doesn't exist yet, retry without it
  if (updateError && (updateError.code === '42703' || updateError.message?.includes('custom_role_title'))) {
    delete memberPayload.custom_role_title;
    const retry = await supabase
      .from('organization_members')
      .update(memberPayload)
      .eq('id', memberId)
      .eq('organization_id', context.organization.id);
    updateError = retry.error;
  }
  
  if (updateError) return { success: false, error: updateError.message };

  return { success: true };
}

export async function updateCoachFullProfile(
  coachId: string,
  data: {
    name?: string;
    nickname?: string;
    email?: string;
    phone?: string;
    cccd?: string;
    role?: OrganizationRole;
    status?: string;
    photo_url?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Not authenticated' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Permission denied' };
  }

  const supabase = await createClient();

  // 1. Fetch coach to get organization_member_id, profile id, and auth_user_id
  const { data: coach, error: fetchCoachError } = await supabase
    .from('coaches')
    .select(`
      id, 
      organization_member_id,
      organization_members (
        id,
        user_id,
        role,
        profiles (
          id,
          auth_user_id,
          email
        )
      )
    `)
    .eq('id', coachId)
    .eq('organization_id', context.organization.id)
    .single();

  if (fetchCoachError || !coach) {
    return { success: false, error: 'Không tìm thấy HLV.' };
  }

  const memberId = coach.organization_member_id;
  // @ts-ignore
  const memberObj = Array.isArray(coach.organization_members) ? coach.organization_members[0] : coach.organization_members;
  const userId = memberObj?.user_id;
  const profileObj = memberObj?.profiles
    ? (Array.isArray(memberObj.profiles) ? memberObj.profiles[0] : memberObj.profiles)
    : null;
  const authUserId: string | null = profileObj?.auth_user_id ?? null;
  const currentRole = memberObj?.role;

  // Validate email update before mutating other fields (avoid "User not found" when coach has no auth account yet)
  if (data.email !== undefined) {
    const trimmedEmail = data.email.trim().toLowerCase();
    if (!authUserId) {
      return {
        success: false,
        error: 'HLV này chưa có tài khoản đăng nhập. Hãy đóng chế độ chỉnh sửa và dùng mục "Gắn email & mời đăng nhập" để liên kết đúng hồ sơ.',
      };
    }
    if (!trimmedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      return { success: false, error: 'Email không hợp lệ.' };
    }
  }

  // 2. Update coaches table (role & permissions live solely on organization_members)
  const coachUpdate: any = {};
  if (data.nickname !== undefined) coachUpdate.nickname = data.nickname;
  if (data.phone !== undefined) coachUpdate.phone = data.phone;
  if (data.cccd !== undefined) coachUpdate.cccd = data.cccd;
  if (data.status !== undefined) coachUpdate.status = data.status;
  if (data.photo_url !== undefined) coachUpdate.photo_url = data.photo_url;

  if (Object.keys(coachUpdate).length > 0) {
    const { error: updateCoachError } = await supabase
      .from('coaches')
      .update(coachUpdate)
      .eq('id', coachId)
      .eq('organization_id', context.organization.id);
    if (updateCoachError) return { success: false, error: updateCoachError.message };
  }

  // 3. Update organization_members table
  const memberUpdate: any = {};
  if (data.status !== undefined) memberUpdate.status = data.status;
  
  if (Object.keys(memberUpdate).length > 0 && memberId) {
    const { error: updateMemberError } = await supabase
      .from('organization_members')
      .update(memberUpdate)
      .eq('id', memberId)
      .eq('organization_id', context.organization.id);
    if (updateMemberError) return { success: false, error: updateMemberError.message };
  }

  // Handle role change specifically if provided and different
  if (data.role && data.role !== currentRole && memberId) {
    const roleRes = await changeRole(memberId, data.role);
    if (!roleRes.success) return { success: false, error: roleRes.error };
  }

  // 4. Update profiles table for name and email
  if ((data.name !== undefined || data.email !== undefined) && userId) {
    try {
      // Import admin client to bypass RLS for updating another user's profile
      const { createAdminClient } = await import('@/utils/supabase/admin');
      const adminClient = createAdminClient();
      
      const profileUpdate: any = {};
      if (data.name !== undefined) profileUpdate.name = data.name;
      // Note: Updating email in profiles doesn't automatically update auth.users email unless handled by triggers.
      // Usually, it's better to update auth.users via adminClient.auth.admin.updateUserById
      if (data.email !== undefined && authUserId) {
        const nextEmail = data.email.trim().toLowerCase();
        profileUpdate.email = nextEmail;
        const authRes = await adminClient.auth.admin.updateUserById(authUserId, { email: nextEmail });
        if (authRes.error) {
          console.error('Failed to update auth user email', authRes.error);
          return { success: false, error: 'Lỗi khi cập nhật email đăng nhập: ' + authRes.error.message };
        }
      }

      if (Object.keys(profileUpdate).length > 0) {
        const { error: updateProfileError } = await adminClient
          .from('profiles')
          .update(profileUpdate)
          .eq('id', userId);
          
        if (updateProfileError) return { success: false, error: updateProfileError.message };
      }
    } catch (e: any) {
      console.error('Failed to update profile name/email', e);
      return { success: false, error: 'Không thể cập nhật thông tin cá nhân (Lỗi quyền).' };
    }
  }

  return { success: true };
}
