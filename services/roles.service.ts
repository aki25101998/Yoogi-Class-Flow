import { createClient } from '@/utils/supabase/server';
import { ROLE_PERMISSION_KEYS } from '@/utils/auth/role-permissions';
import type { OrganizationRole, OrganizationRoleDefinition } from '@/types/organization';
import { getCurrentOrganizationContext } from './organization.service';

const defaultRoles = {
  owner: { name: 'Chủ trung tâm', description: 'Quản lý và sở hữu trung tâm.', permissions: ROLE_PERMISSION_KEYS },
  admin: { name: 'Quản trị viên', description: 'Quản lý toàn bộ hoạt động của trung tâm.', permissions: ROLE_PERMISSION_KEYS },
  head_coach: { name: 'HLV trưởng', description: 'Phụ trách chuyên môn và các lớp được phân công.', permissions: ['manage_attendance'] },
  assistant_coach: { name: 'HLV phụ', description: 'Dạy và điểm danh các lớp được phân công.', permissions: [] },
} satisfies Record<OrganizationRole, { name: string; description: string; permissions: string[] }>;

const roleCodes = Object.keys(defaultRoles) as OrganizationRole[];

export function isSystemRole(code: string): code is OrganizationRole {
  return Object.hasOwn(defaultRoles, code);
}

const coachRolePermissions = {
  head_coach: ['VIEW_CLASSES', 'VIEW_STUDENTS', 'TAKE_ATTENDANCE', 'VIEW_ATTENDANCE', 'VIEW_SCHEDULE', 'VIEW_SALARY'],
  assistant_coach: ['VIEW_ASSIGNED_CLASSES', 'VIEW_ASSIGNED_STUDENTS', 'TAKE_ATTENDANCE', 'VIEW_ATTENDANCE', 'VIEW_SCHEDULE', 'VIEW_MY_EARNINGS'],
};

export function getCoachPermissions(role: OrganizationRole, permissions: string[]) {
  if (role !== 'head_coach' && role !== 'assistant_coach') return permissions;
  return [...new Set([...coachRolePermissions[role], ...permissions])];
}

type RoleReference = { id: string; role: OrganizationRole; custom_role_title: string | null; permissions: string[] | null };

function roleTitle(row: RoleReference) {
  return row.custom_role_title?.trim() ||
    row.permissions?.find(p => typeof p === 'string' && p.startsWith('title:'))?.slice(6).trim() || '';
}

function titleKey(value: string) {
  return value.trim().normalize('NFC').toLocaleLowerCase('vi');
}

export async function getRoleDefinitions(orgId: string, supabase: Awaited<ReturnType<typeof createClient>>) {
  const { data, error } = await supabase.from('organization_roles')
    .select('id, organization_id, name, code, base_role, description, permissions, is_system, created_at, updated_at')
    .eq('organization_id', orgId).order('created_at');
  if (error) throw error;
  return (data ?? []).map((role): OrganizationRoleDefinition => ({
    ...role,
    description: role.description ?? '',
    permissions: Array.isArray(role.permissions) ? role.permissions.filter((permission: unknown) => typeof permission === 'string') : [],
  }));
}

function memberRoleReferences(orgId: string, supabase: Awaited<ReturnType<typeof createClient>>) {
  return supabase.from('organization_members')
    .select('id, role, custom_role_title, permissions')
    .eq('organization_id', orgId).neq('status', 'removed')
    .overrideTypes<RoleReference[], { merge: false }>();
}

export async function getOrganizationRoles(orgId: string) {
  const supabase = await createClient();
  const [definitions, { data, error }] = await Promise.all([
    getRoleDefinitions(orgId, supabase),
    memberRoleReferences(orgId, supabase),
  ]);
  if (error) throw error;
  const members = data ?? [];

  const systemRoles = roleCodes.map(code => {
    const saved = definitions.find(role => role.code === code);
    const defaults = defaultRoles[code];
    return {
      ...defaults,
      ...saved,
      id: saved?.id ?? `default-${code}`,
      organization_id: orgId,
      code,
      base_role: code,
      is_system: true,
      permissions: code === 'owner' || code === 'admin' ? ROLE_PERMISSION_KEYS : saved?.permissions ?? defaults.permissions,
      member_count: members.filter(member => member.role === code && !roleTitle(member)).length,
    };
  });
  const customRoles = definitions.filter(role => !isSystemRole(role.code)).map(role => ({
    ...role,
    is_system: false,
    member_count: members.filter(member => titleKey(roleTitle(member)) === titleKey(role.name)).length,
  }));

  // Existing members may have a title from before role definitions were available.
  const legacyTitles = new Map<string, OrganizationRoleDefinition>();
  const definedTitles = new Set(customRoles.map(role => titleKey(role.name)));
  for (const member of members) {
    const name = roleTitle(member);
    const key = titleKey(name);
    if (!key || definedTitles.has(key)) continue;
    const existing = legacyTitles.get(key);
    if (existing) {
      existing.member_count = (existing.member_count ?? 0) + 1;
    } else {
      legacyTitles.set(key, {
        id: `legacy-${key}`, organization_id: orgId, code: key,
        name, base_role: member.role, is_system: false, description: 'Chức danh cũ',
        permissions: [], member_count: 1,
      });
    }
  }

  return [...systemRoles, ...customRoles, ...legacyTitles.values()];
}

type RoleInput = {
  id?: string;
  name: string;
  base_role: OrganizationRole;
  description?: string;
  permissions: string[];
};

async function getRoleManager() {
  const context = await getCurrentOrganizationContext();
  if (!context?.organization || !['owner', 'admin'].includes(context.membership?.role ?? '')) return null;
  return { orgId: context.organization.id, supabase: await createClient() };
}

async function pendingRoleReferences(orgId: string, supabase: Awaited<ReturnType<typeof createClient>>) {
  const { data, error } = await supabase.from('organization_invitations')
    .select('id, role, custom_role_title, permissions')
    .eq('organization_id', orgId).eq('status', 'pending')
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .overrideTypes<RoleReference[], { merge: false }>();
  if (error) throw error;
  return data ?? [];
}

const saveError = 'Không lưu được vai trò. Vui lòng thử lại.';

export async function saveOrganizationRole(input: RoleInput) {
  const manager = await getRoleManager();
  if (!manager) return { success: false, error: 'Chỉ Chủ trung tâm và Quản trị viên có thể chỉnh sửa vai trò.' };
  const { orgId, supabase } = manager;
  const name = input.name.trim().normalize('NFC');
  if (!name || name.length > 80 || !Array.isArray(input.permissions) || !['head_coach', 'assistant_coach'].includes(input.base_role)) {
    return { success: false, error: 'Nhập tên và chọn vai trò nền phù hợp.' };
  }

  try {
    const definitions = await getRoleDefinitions(orgId, supabase);
    const defaultCode = input.id?.startsWith('default-') ? input.id.slice(8) : undefined;
    const existing = definitions.find(role => role.id === input.id || (defaultCode && role.code === defaultCode));
    const systemCode = existing?.code ?? defaultCode;
    const system = !!systemCode && isSystemRole(systemCode);
    if (input.id && !existing && (!defaultCode || !isSystemRole(defaultCode))) {
      return { success: false, error: 'Vai trò đã thay đổi. Hãy tải lại trang.' };
    }
    if ((system && systemCode !== input.base_role) || (existing && existing.base_role !== input.base_role)) {
      return { success: false, error: 'Vai trò nền đã được cố định khi tạo.' };
    }

    const [{ data: members, error: membersError }, invitations] = await Promise.all([
      memberRoleReferences(orgId, supabase),
      system ? [] : pendingRoleReferences(orgId, supabase),
    ]);
    if (membersError) throw membersError;
    const key = titleKey(name);
    const oldKey = existing && !system ? titleKey(existing.name) : undefined;
    const effectiveTitle = (reference: RoleReference) => titleKey(roleTitle(reference));
    const assigned = (members ?? []).filter(member => system
      ? member.role === input.base_role && !roleTitle(member)
      : oldKey !== undefined && effectiveTitle(member) === oldKey);

    if (!system && (definitions.some(role => role.id !== existing?.id && titleKey(role.name) === key) ||
        roleCodes.some(code => titleKey(defaultRoles[code].name) === key) ||
        (key !== oldKey && [...(members ?? []), ...invitations].some(row => effectiveTitle(row) === key)))) {
      return { success: false, error: 'Tên vai trò này đã được sử dụng trong trung tâm.' };
    }
    if (oldKey && existing?.name !== name && (assigned.length || invitations.some(row => effectiveTitle(row) === oldKey))) {
      return { success: false, error: 'Hãy chuyển thành viên và thu hồi lời mời đang dùng vai trò này trước khi đổi tên.' };
    }
    if (assigned.some(member => member.role !== input.base_role)) {
      return { success: false, error: 'Có thành viên dùng cùng tên với vai trò nền khác. Hãy đổi vai trò của thành viên trước.' };
    }

    const permissions = ROLE_PERMISSION_KEYS.filter(key => input.permissions.includes(key));
    const updatedAt = new Date().toISOString();
    const payload = {
      organization_id: orgId,
      name: system ? defaultRoles[input.base_role].name : name,
      code: system ? input.base_role : existing?.code ?? `custom_${key}`,
      base_role: input.base_role,
      description: input.description?.trim().slice(0, 200) ?? '',
      permissions,
      is_system: system,
      updated_at: updatedAt,
    };
    const update = existing
      ? supabase.from('organization_roles').update(payload).eq('organization_id', orgId).eq('id', existing.id)
        .filter('updated_at', existing.updated_at ? 'eq' : 'is', existing.updated_at ?? null)
      : supabase.from('organization_roles').insert(payload);
    const { data: saved, error } = await update.select('id').maybeSingle();
    if (error) throw error;
    if (!saved) return { success: false, error: 'Vai trò vừa được thay đổi. Hãy tải lại và thử lại.' };

    if (assigned.length) {
      const memberPermissions = getCoachPermissions(input.base_role, system ? permissions : [...permissions, `title:${name}`]);
      const { error: syncError } = await supabase.from('organization_members')
        .update({ permissions: memberPermissions })
        .eq('organization_id', orgId).eq('role', input.base_role)
        .neq('status', 'removed').in('id', assigned.map(member => member.id));
      if (syncError) {
        const rollback = existing
          ? supabase.from('organization_roles').update({
            name: existing.name, permissions: existing.permissions, description: existing.description,
            is_system: existing.is_system, updated_at: existing.updated_at ?? null,
          })
          : supabase.from('organization_roles').delete();
        const { error: rollbackError } = await rollback.eq('organization_id', orgId).eq('id', saved.id).eq('updated_at', updatedAt);
        if (rollbackError) console.error('Could not roll back role definition:', rollbackError);
        throw syncError;
      }
    }
    return { success: true };
  } catch (error) {
    console.error('Could not save role:', error);
    return { success: false, error: saveError };
  }
}

export async function deleteOrganizationRole(roleId: string) {
  const manager = await getRoleManager();
  if (!manager) return { success: false, error: 'Chỉ Chủ trung tâm và Quản trị viên có thể xóa vai trò.' };
  const { orgId, supabase } = manager;
  try {
    const definitions = await getRoleDefinitions(orgId, supabase);
    const role = definitions.find(item => item.id === roleId);
    if (!role || isSystemRole(role.code)) return { success: false, error: 'Vai trò này không thể xóa.' };
    const [{ data: members, error: membersError }, invitations] = await Promise.all([
      memberRoleReferences(orgId, supabase),
      pendingRoleReferences(orgId, supabase),
    ]);
    if (membersError) throw membersError;
    if ([...(members ?? []), ...invitations].some(row => titleKey(roleTitle(row)) === titleKey(role.name))) {
      return { success: false, error: 'Vai trò này đang được dùng bởi thành viên hoặc lời mời.' };
    }

    const { data, error } = await supabase.from('organization_roles').delete()
      .eq('id', roleId).eq('organization_id', orgId)
      .filter('updated_at', role.updated_at ? 'eq' : 'is', role.updated_at ?? null)
      .select('id').maybeSingle();
    if (error) throw error;
    return data ? { success: true } : { success: false, error: 'Vai trò vừa được thay đổi. Hãy tải lại và thử lại.' };
  } catch (error) {
    console.error('Could not delete role:', error);
    return { success: false, error: 'Không xóa được vai trò. Vui lòng thử lại.' };
  }
}

export async function resetRolePermissionsToDefault(role: OrganizationRole) {
  if (role !== 'head_coach' && role !== 'assistant_coach') return { success: false, error: 'Vai trò này luôn có toàn quyền.' };
  return saveOrganizationRole({ id: `default-${role}`, base_role: role, ...defaultRoles[role] });
}

export function permissionsForAssignedRole(definitions: OrganizationRoleDefinition[], role: OrganizationRole, customTitle?: string) {
  const key = titleKey(customTitle ?? '');
  const definition = key
    ? definitions.find(item => !isSystemRole(item.code) && titleKey(item.name) === key)
    : (role === 'owner' || role === 'admin' ? undefined : definitions.find(item => item.code === role));
  if (definition && definition.base_role !== role) return null;
  const permissions = definition?.permissions ?? defaultRoles[role].permissions;
  return getCoachPermissions(role, role === 'owner' ? [...permissions, 'manage_organization'] : permissions);
}
