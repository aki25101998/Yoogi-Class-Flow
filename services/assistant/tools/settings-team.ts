import { getBankByBin } from '@/constants/banks';
import {
  changeRole,
  inviteMember,
  reactivateMember,
  removeMember,
  revokeInvitation,
  suspendMember,
} from '@/services/members.service';
import {
  deleteOrganizationRole,
  resetRolePermissionsToDefault,
  saveOrganizationRole,
} from '@/services/roles.service';
import type { OrganizationRole } from '@/types/organization';
import { formatTitleCase, isValidUuid, normalizeEmail, safeErrorMessage, validateBankSettingsInput } from '../helpers';
import type { AssistantTool } from '../tool-registry';

export const settingsTeamTools: AssistantTool[] = [
  {
    name: 'invite_member',
    description: 'Tạo lời mời tham gia trung tâm qua email (yêu cầu xác nhận; Owner/Admin). Nếu muốn gắn email vào hồ sơ HLV chưa có tài khoản đăng nhập, hãy truyền thêm target_coach_id.',
    parameters: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        role: { type: 'string', enum: ['admin', 'head_coach', 'assistant_coach'] },
        custom_role_title: { type: 'string' },
        permissions: { type: 'array', items: { type: 'string' } },
        target_coach_id: { type: 'string', description: 'UUID của hồ sơ HLV chưa gắn tài khoản đăng nhập cần liên kết.' },
      },
      required: ['email', 'role'],
    },
    modules: ['members'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'permission' }),
    async preview(ctx, args) {
      const email = typeof args.email === 'string' ? normalizeEmail(args.email) : null;
      const role = args.role as OrganizationRole;
      if (!email || !['admin', 'head_coach', 'assistant_coach'].includes(role)) {
        return { ok: false, error: 'Email hoặc vai trò không hợp lệ.' };
      }
      if (role === 'admin' && !ctx.isOwner) return { ok: false, error: 'Chỉ Chủ trung tâm mới được mời Quản trị viên.' };
      const customTitle = typeof args.custom_role_title === 'string' && args.custom_role_title.trim() ? formatTitleCase(args.custom_role_title) : undefined;
      return {
        ok: true,
        normalizedArgs: { ...args, email, role, ...(customTitle ? { custom_role_title: customTitle } : {}) },
        preview: {
          title: `Mời thành viên ${email}`,
          summary: `Tạo lời mời với vai trò ${role}.`,
          fields: [
            { label: 'Email', value: email },
            { label: 'Vai trò', value: role },
            ...(customTitle ? [{ label: 'Chức danh', value: customTitle }] : []),
          ],
          confirmLabel: 'Tạo lời mời',
        },
      };
    },
    async execute(_ctx, args) {
      const res = await inviteMember(
        String(args.email),
        args.role as OrganizationRole,
        typeof args.custom_role_title === 'string' ? args.custom_role_title : undefined,
        Array.isArray(args.permissions) ? args.permissions.filter((p): p is string => typeof p === 'string') : undefined,
        isValidUuid(args.target_coach_id) ? args.target_coach_id : undefined,
      );
      if (!res.success) return { ok: false, error: res.error || 'Không tạo được lời mời.' };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: `Mời ${args.email}`,
        summary: `Đã tạo lời mời cho ${args.email}. Link mời: ${res.invitationUrl ?? ''}`,
        data: { invitation_url: res.invitationUrl },
        modules: ['members'],
      };
    },
  },
  {
    name: 'revoke_invitation',
    description: 'Thu hồi lời mời đang chờ (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { invitation_id: { type: 'string' } }, required: ['invitation_id'] },
    modules: ['members'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.invitation_id)) return { ok: false, error: 'Thiếu invitation_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Thu hồi lời mời', summary: `Thu hồi lời mời ${args.invitation_id}.`, fields: [{ label: 'Mã lời mời', value: args.invitation_id }], confirmLabel: 'Thu hồi' } };
    },
    async execute(_ctx, args) {
      const res = await revokeInvitation(String(args.invitation_id));
      if (!res.success) return { ok: false, error: res.error || 'Không thu hồi được lời mời.' };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Thu hồi lời mời', summary: 'Đã thu hồi lời mời.', modules: ['members'] };
    },
  },
  {
    name: 'change_member_role',
    description: 'Đổi vai trò hoặc quyền của thành viên (không thể đổi owner hoặc tự đổi mình; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        member_id: { type: 'string' },
        new_role: { type: 'string', enum: ['admin', 'head_coach', 'assistant_coach'] },
        custom_role_title: { type: 'string' },
        permissions: { type: 'array', items: { type: 'string' } },
      },
      required: ['member_id', 'new_role'],
    },
    modules: ['members', 'roles'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'permission' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.member_id)) return { ok: false, error: 'Thiếu member_id.' };
      const { data: member } = await ctx.supabase.from('organization_members').select('id, role, profiles(name, email)').eq('id', args.member_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!member) return { ok: false, error: 'Không tìm thấy thành viên.' };
      if (member.role === 'owner') return { ok: false, error: 'Không thể đổi vai trò Chủ trung tâm qua chat.' };
      const profile = member.profiles as unknown as { name?: string; email?: string } | null;
      const customTitle = typeof args.custom_role_title === 'string' && args.custom_role_title.trim() ? formatTitleCase(args.custom_role_title) : undefined;
      return {
        ok: true,
        normalizedArgs: { ...args, ...(customTitle ? { custom_role_title: customTitle } : {}) },
        preview: {
          title: `Đổi vai trò — ${profile?.name || profile?.email || 'Thành viên'}`,
          summary: `Đổi vai trò từ ${member.role} → ${String(args.new_role)}.`,
          fields: [
            { label: 'Thành viên', value: profile?.name || profile?.email || args.member_id },
            { label: 'Vai trò', before: member.role, value: String(args.new_role) },
          ],
          confirmLabel: 'Cập nhật vai trò',
        },
      };
    },
    async execute(_ctx, args) {
      const res = await changeRole(
        String(args.member_id),
        args.new_role as OrganizationRole,
        typeof args.custom_role_title === 'string' ? args.custom_role_title : undefined,
        Array.isArray(args.permissions) ? args.permissions.filter((p): p is string => typeof p === 'string') : undefined,
      );
      if (!res.success) return { ok: false, error: res.error || 'Không đổi được vai trò.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Đổi vai trò thành viên', summary: `Đã đổi vai trò sang ${args.new_role}.`, modules: ['members', 'roles'] };
    },
  },
  {
    name: 'suspend_member',
    description: 'Đình chỉ tạm thời một thành viên (chặn owner/tự đình chỉ; yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { member_id: { type: 'string' } }, required: ['member_id'] },
    modules: ['members', 'coaches'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'permission' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.member_id)) return { ok: false, error: 'Thiếu member_id.' };
      const { data: m } = await ctx.supabase.from('organization_members').select('id, role, profiles(name, email)').eq('id', args.member_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!m || m.role === 'owner') return { ok: false, error: 'Không tìm thấy thành viên hoặc không thể đình chỉ Chủ trung tâm.' };
      const p = m.profiles as unknown as { name?: string; email?: string } | null;
      return { ok: true, normalizedArgs: { member_id: m.id }, preview: { title: `Đình chỉ ${p?.name || p?.email || 'thành viên'}`, summary: 'Khóa quyền truy cập trung tâm của thành viên.', fields: [{ label: 'Thành viên', value: p?.name || p?.email || m.id }], confirmLabel: 'Xác nhận đình chỉ' } };
    },
    async execute(_ctx, args) {
      const res = await suspendMember(String(args.member_id));
      if (!res.success) return { ok: false, error: res.error || 'Không đình chỉ được thành viên.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Đình chỉ thành viên', summary: 'Đã đình chỉ thành viên.', modules: ['members', 'coaches'] };
    },
  },
  {
    name: 'reactivate_member',
    description: 'Kích hoạt lại thành viên đang bị đình chỉ (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { member_id: { type: 'string' } }, required: ['member_id'] },
    modules: ['members', 'coaches'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'permission' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.member_id)) return { ok: false, error: 'Thiếu member_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Kích hoạt lại thành viên', summary: `Kích hoạt lại ${args.member_id}.`, fields: [{ label: 'Mã thành viên', value: args.member_id }], confirmLabel: 'Kích hoạt lại' } };
    },
    async execute(_ctx, args) {
      const res = await reactivateMember(String(args.member_id));
      if (!res.success) return { ok: false, error: res.error || 'Không kích hoạt lại được thành viên.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Kích hoạt thành viên', summary: 'Đã kích hoạt lại thành viên.', modules: ['members', 'coaches'] };
    },
  },
  {
    name: 'remove_member',
    description: 'Xóa thành viên khỏi trung tâm (chặn owner/tự xóa; yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { member_id: { type: 'string' } }, required: ['member_id'] },
    modules: ['members', 'coaches'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.member_id)) return { ok: false, error: 'Thiếu member_id.' };
      const { data: m } = await ctx.supabase.from('organization_members').select('id, role, profiles(name, email)').eq('id', args.member_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!m || m.role === 'owner') return { ok: false, error: 'Không tìm thấy thành viên hoặc không thể xóa Chủ trung tâm.' };
      const p = m.profiles as unknown as { name?: string; email?: string } | null;
      return { ok: true, normalizedArgs: { member_id: m.id }, preview: { title: `Xóa thành viên ${p?.name || p?.email || ''}`.trim(), summary: 'Gỡ quyền truy cập và ngừng hoạt động hồ sơ HLV liên kết.', fields: [{ label: 'Thành viên', value: p?.name || p?.email || m.id }], confirmLabel: 'Xác nhận xóa' } };
    },
    async execute(_ctx, args) {
      const res = await removeMember(String(args.member_id));
      if (!res.success) return { ok: false, error: res.error || 'Không xóa được thành viên.' };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa thành viên', summary: 'Đã xóa thành viên khỏi trung tâm.', modules: ['members', 'coaches'] };
    },
  },
  {
    name: 'save_role',
    description: 'Tạo hoặc cập nhật định nghĩa vai trò và danh sách quyền (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        base_role: { type: 'string', enum: ['head_coach', 'assistant_coach'] },
        description: { type: 'string' },
        permissions: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'base_role', 'permissions'],
    },
    modules: ['roles', 'members'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'permission' }),
    async preview(_ctx, args) {
      const perms = Array.isArray(args.permissions) ? args.permissions.filter((p): p is string => typeof p === 'string') : [];
      const roleName = formatTitleCase(String(args.name ?? ''));
      return {
        ok: true,
        normalizedArgs: { ...args, name: roleName, permissions: perms },
        preview: {
          title: `Lưu vai trò "${roleName}"`,
          summary: `Vai trò nền: ${String(args.base_role)} (${perms.length} quyền).`,
          fields: [
            { label: 'Tên vai trò', value: roleName },
            { label: 'Vai trò nền', value: String(args.base_role) },
            { label: 'Quyền', value: perms.join(', ') || 'Không có' },
          ],
          confirmLabel: 'Lưu vai trò',
        },
      };
    },
    async execute(_ctx, args) {
      const res = await saveOrganizationRole({
        id: typeof args.id === 'string' ? args.id : undefined,
        name: String(args.name),
        base_role: args.base_role as OrganizationRole,
        description: typeof args.description === 'string' ? args.description : undefined,
        permissions: Array.isArray(args.permissions) ? args.permissions.filter((p): p is string => typeof p === 'string') : [],
      });
      if (!res.success) return { ok: false, error: res.error || 'Không lưu được vai trò.' };
      return { ok: true, mutated: true, outcome: 'updated', label: String(args.name), summary: `Đã lưu vai trò "${args.name}".`, modules: ['roles', 'members'] };
    },
  },
  {
    name: 'delete_role',
    description: 'Xóa vai trò tùy biến chưa được sử dụng (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { role_id: { type: 'string' } }, required: ['role_id'] },
    modules: ['roles'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(_ctx, args) {
      if (!isValidUuid(args.role_id)) return { ok: false, error: 'Thiếu role_id.' };
      return { ok: true, normalizedArgs: args, preview: { title: 'Xóa vai trò tùy biến', summary: `Xóa vai trò ${args.role_id}.`, fields: [{ label: 'Mã vai trò', value: args.role_id }], confirmLabel: 'Xác nhận xóa' } };
    },
    async execute(_ctx, args) {
      const res = await deleteOrganizationRole(String(args.role_id));
      if (!res.success) return { ok: false, error: res.error || 'Không xóa được vai trò.' };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa vai trò', summary: 'Đã xóa vai trò.', modules: ['roles'] };
    },
  },
  {
    name: 'reset_role_defaults',
    description: 'Đặt lại quyền mặc định cho vai trò head_coach hoặc assistant_coach (yêu cầu xác nhận).',
    parameters: { type: 'object', properties: { role_code: { type: 'string', enum: ['head_coach', 'assistant_coach'] } }, required: ['role_code'] },
    modules: ['roles', 'members'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'permission' }),
    async preview(_ctx, args) {
      return { ok: true, normalizedArgs: args, preview: { title: `Đặt lại quyền mặc định (${String(args.role_code)})`, summary: 'Khôi phục ma trận quyền gốc cho vai trò này.', fields: [{ label: 'Vai trò', value: String(args.role_code) }], confirmLabel: 'Đặt lại mặc định' } };
    },
    async execute(_ctx, args) {
      const res = await resetRolePermissionsToDefault(args.role_code as OrganizationRole);
      if (!res.success) return { ok: false, error: res.error || 'Không đặt lại được quyền.' };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Đặt lại quyền vai trò', summary: `Đã đặt lại quyền mặc định cho ${args.role_code}.`, modules: ['roles', 'members'] };
    },
  },
  {
    name: 'update_organization_name',
    description: 'Đổi tên hiển thị của trung tâm đang chọn (Owner/Admin).',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    modules: ['settings'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const name = typeof args.name === 'string' ? formatTitleCase(args.name) : '';
      if (!name || name.length > 120) return { ok: false, error: 'Tên trung tâm phải từ 1 đến 120 ký tự.' };
      const { error } = await ctx.supabase.from('organizations').update({ name, updated_at: new Date().toISOString() }).eq('id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không đổi được tên trung tâm.') };
      return { ok: true, mutated: true, outcome: 'updated', label: name, summary: `Đã đổi tên trung tâm thành "${name}".`, modules: ['settings'] };
    },
  },
  {
    name: 'update_org_bank_settings',
    description: 'Cập nhật cấu hình tài khoản ngân hàng VietQR của trung tâm (hiển thị diff cả 4 trường cũ → mới; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        bank_bin: { type: 'string', description: 'Mã BIN 6 số theo danh mục VIETNAM_BANKS (ví dụ MBBank: 970422, Vietcombank: 970436).' },
        bank_account_number: { type: 'string' },
        bank_account_name: { type: 'string' },
      },
      required: ['bank_bin', 'bank_account_number', 'bank_account_name'],
    },
    modules: ['settings', 'tuition'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'settings' }),
    async preview(ctx, args) {
      const validated = validateBankSettingsInput(
        {
          bank_bin: String(args.bank_bin ?? ''),
          bank_account_number: String(args.bank_account_number ?? ''),
          bank_account_name: String(args.bank_account_name ?? ''),
        },
        getBankByBin,
      );
      if (!validated.valid) return { ok: false, error: validated.error };
      const { data: org } = await ctx.supabase
        .from('organizations')
        .select('bank_bin, bank_name, bank_account_number, bank_account_name')
        .eq('id', ctx.organizationId)
        .maybeSingle();
      const next = validated.data;
      return {
        ok: true,
        normalizedArgs: next,
        preview: {
          title: 'Cập nhật tài khoản ngân hàng VietQR',
          summary: `Cập nhật sang ${next.bank_name} — ${next.bank_account_number}.`,
          fields: [
            { label: 'Mã BIN', before: org?.bank_bin || 'Chưa cấu hình', value: next.bank_bin },
            { label: 'Ngân hàng', before: org?.bank_name || 'Chưa cấu hình', value: next.bank_name },
            { label: 'Số tài khoản', before: org?.bank_account_number || 'Chưa cấu hình', value: next.bank_account_number },
            { label: 'Chủ tài khoản', before: org?.bank_account_name || 'Chưa cấu hình', value: next.bank_account_name },
          ],
          warning: 'Thông tin này sẽ xuất hiện trực tiếp trên mã VietQR thu học phí.',
          confirmLabel: 'Xác nhận cập nhật VietQR',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase
        .from('organizations')
        .update({
          bank_bin: String(args.bank_bin),
          bank_name: String(args.bank_name),
          bank_account_number: String(args.bank_account_number),
          bank_account_name: String(args.bank_account_name),
          updated_at: new Date().toISOString(),
        })
        .eq('id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không cập nhật được tài khoản ngân hàng.') };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Tài khoản VietQR', summary: `Đã cập nhật tài khoản VietQR sang ${args.bank_name} (${args.bank_account_number}).`, modules: ['settings', 'tuition'] };
    },
  },
];
