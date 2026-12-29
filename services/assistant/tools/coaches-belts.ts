import { formatTitleCase, isValidUuid, normalizeBirthDate, normalizeEmail, normalizePhone, normalizeText, safeErrorMessage } from '../helpers';
import type { AssistantTool } from '../tool-registry';

export const coachesBeltsTools: AssistantTool[] = [
  {
    name: 'create_coach',
    description: 'Tạo hồ sơ huấn luyện viên (HLV) mới trong trung tâm (chỉ cần tên, không bắt buộc email/tài khoản đăng nhập). Tự chuẩn hóa viết hoa chữ đầu và chống trùng trong cùng trung tâm. Dùng khi người dùng muốn thêm HLV mới mà chưa có trong hệ thống.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Họ tên đầy đủ của HLV (bắt buộc).' },
        role: { type: 'string', enum: ['head_coach', 'assistant_coach'], description: 'Vai trò mặc định assistant_coach nếu không nêu rõ.' },
        nickname: { type: 'string' },
        phone: { type: 'string' },
        email: { type: 'string', description: 'Chỉ truyền nếu người dùng cung cấp email thật.' },
        level: { type: 'string' },
        membership_number: { type: 'string' },
        cccd: { type: 'string' },
        dob: { type: 'string', description: 'YYYY-MM-DD hoặc DD/MM/YYYY.' },
        gender: { type: 'string' },
        address: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['name'],
    },
    modules: ['coaches', 'members'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const rawName = typeof args.name === 'string' ? formatTitleCase(args.name) : '';
      if (!rawName || rawName.length > 120) {
        return { ok: false, error: 'Tên huấn luyện viên phải từ 1 đến 120 ký tự.' };
      }

      const role = args.role === 'head_coach' ? 'head_coach' : 'assistant_coach';
      let email: string | null = null;
      if (typeof args.email === 'string' && args.email.trim()) {
        email = normalizeEmail(args.email);
        if (!email) return { ok: false, error: 'Email huấn luyện viên không hợp lệ.' };
      }

      let phone: string | null = null;
      if (typeof args.phone === 'string' && args.phone.trim()) {
        phone = normalizePhone(args.phone);
        if (!phone) return { ok: false, error: 'Số điện thoại HLV không hợp lệ.' };
      }

      let dob: string | null = null;
      if (typeof args.dob === 'string' && args.dob.trim()) {
        dob = normalizeBirthDate(args.dob);
        if (!dob) return { ok: false, error: 'Ngày sinh HLV không hợp lệ.' };
      }

      const nickname = typeof args.nickname === 'string' && args.nickname.trim() ? formatTitleCase(args.nickname) : null;
      const level = typeof args.level === 'string' && args.level.trim() ? formatTitleCase(args.level) : null;

      const { data, error } = await ctx.supabase.rpc('create_coach_profile', {
        p_org_id: ctx.organizationId,
        p_name: rawName,
        p_role: role,
        p_email: email,
        p_phone: phone,
        p_nickname: nickname,
        p_level: level,
        p_membership_number: typeof args.membership_number === 'string' && args.membership_number.trim() ? args.membership_number.trim() : null,
        p_cccd: typeof args.cccd === 'string' && args.cccd.trim() ? args.cccd.trim() : null,
        p_dob: dob,
        p_gender: typeof args.gender === 'string' && args.gender.trim() ? args.gender.trim() : null,
        p_address: typeof args.address === 'string' && args.address.trim() ? args.address.trim() : null,
        p_note: typeof args.note === 'string' && args.note.trim() ? args.note.trim() : null,
      });

      if (error || !data) {
        return { ok: false, error: safeErrorMessage(error, 'Không thể tạo hồ sơ huấn luyện viên.') };
      }

      const result = data as {
        created?: boolean;
        already_exists?: boolean;
        coach_id: string;
        name: string;
        email?: string | null;
        role: string;
        status?: string;
      };

      const label = nickname || result.name || rawName;
      if (result.already_exists) {
        return {
          ok: true,
          mutated: false,
          label,
          data: result,
          entityRefs: [{ kind: 'coach', id: result.coach_id, label }],
        };
      }

      const roleLabel = result.role === 'head_coach' ? 'HLV trưởng' : 'HLV phụ';
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label,
        summary: `Đã thêm huấn luyện viên "${result.name}" (${roleLabel}${result.email ? `, ${result.email}` : ', chưa gắn email'}).`,
        data: result,
        modules: ['coaches', 'members'],
        entityRefs: [{ kind: 'coach', id: result.coach_id, label }],
      };
    },
  },
  {
    name: 'update_coach_profile',
    description: 'Cập nhật hồ sơ chuyên môn/liên hệ của HLV (không đổi email đăng nhập, vai trò hoặc quyền hạn).',
    parameters: {
      type: 'object',
      properties: {
        coach_id: { type: 'string' },
        nickname: { type: 'string' },
        phone: { type: 'string' },
        level: { type: 'string' },
        membership_number: { type: 'string' },
        dob: { type: 'string' },
        gender: { type: 'string' },
        address: { type: 'string' },
        note: { type: 'string' },
        cccd: { type: 'string' },
      },
      required: ['coach_id'],
    },
    modules: ['coaches'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.coach_id)) return { ok: false, error: 'Thiếu mã HLV hợp lệ.' };
      const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
      for (const key of ['nickname', 'level', 'membership_number', 'gender', 'address', 'note', 'cccd'] as const) {
        if (typeof args[key] === 'string' && args[key].trim()) {
          update[key] = (key === 'nickname' || key === 'level') ? formatTitleCase(args[key]) : args[key].trim();
        }
      }
      if (typeof args.phone === 'string' && args.phone.trim()) {
        const phone = normalizePhone(args.phone);
        if (!phone) return { ok: false, error: 'Số điện thoại HLV không hợp lệ.' };
        update.phone = phone;
      }
      if (typeof args.dob === 'string' && args.dob.trim()) {
        const dob = normalizeBirthDate(args.dob);
        if (!dob) return { ok: false, error: 'Ngày sinh HLV không hợp lệ.' };
        update.dob = dob;
      }
      if (Object.keys(update).length <= 1) return { ok: false, error: 'Chưa có thông tin cần cập nhật.' };

      const { data, error } = await ctx.supabase
        .from('coaches')
        .update(update)
        .eq('id', args.coach_id)
        .eq('organization_id', ctx.organizationId)
        .select('id, nickname, organization_members(profiles(name))')
        .maybeSingle();
      if (error || !data) return { ok: false, error: safeErrorMessage(error, 'Không tìm thấy hoặc không cập nhật được HLV.') };
      const member = data.organization_members as unknown as { profiles?: { name?: string } } | null;
      const name = data.nickname || member?.profiles?.name || 'HLV';
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: name,
        summary: `Đã cập nhật thông tin hồ sơ HLV "${name}".`,
        modules: ['coaches'],
        entityRefs: [{ kind: 'coach', id: data.id, label: name }],
      };
    },
  },
  {
    name: 'add_belts',
    description: 'Thêm một hoặc nhiều cấp đai mới (tự khử trùng tên không phân biệt hoa/thường). Thêm > 1 đai sẽ yêu cầu xác nhận.',
    parameters: {
      type: 'object',
      properties: {
        names: { type: 'array', items: { type: 'string' } },
        is_active: { type: 'boolean' },
      },
      required: ['names'],
    },
    modules: ['belts'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: (_ctx, args) => {
      const names = Array.isArray(args.names) ? args.names.filter(n => typeof n === 'string' && n.trim()) : [];
      return names.length > 1 ? { mode: 'confirm', category: 'bulk' } : { mode: 'auto' };
    },
    async preview(ctx, args) {
      const names = [...new Map(
        (Array.isArray(args.names) ? args.names : [])
          .filter((n): n is string => typeof n === 'string' && Boolean(n.trim()))
          .map(n => [normalizeText(n), formatTitleCase(n)]),
      ).values()];
      if (names.length === 0) return { ok: false, error: 'Cần ít nhất 1 tên cấp đai.' };
      const { data: existing } = await ctx.supabase.from('organization_belts').select('name').eq('organization_id', ctx.organizationId);
      const existingKeys = new Set((existing ?? []).map(b => normalizeText(b.name)));
      const fresh = names.filter(n => !existingKeys.has(normalizeText(n)));
      if (fresh.length === 0) return { ok: false, error: 'Tất cả cấp đai yêu cầu đều đã tồn tại.' };
      return {
        ok: true,
        normalizedArgs: { names: fresh, is_active: args.is_active !== false },
        preview: {
          title: `Thêm ${fresh.length} cấp đai mới`,
          summary: `Thêm các cấp đai: ${fresh.join(', ')}.`,
          fields: [{ label: 'Danh sách đai mới', value: fresh.join(', ') }],
          confirmLabel: 'Xác nhận thêm',
        },
      };
    },
    async execute(ctx, args) {
      const names = [...new Map(
        (Array.isArray(args.names) ? args.names : [])
          .filter((n): n is string => typeof n === 'string' && Boolean(n.trim()))
          .map(n => [normalizeText(n), formatTitleCase(n)]),
      ).values()];
      if (names.length === 0) return { ok: false, error: 'Cần ít nhất 1 tên cấp đai.' };

      const { data: existing } = await ctx.supabase
        .from('organization_belts')
        .select('name, display_order')
        .eq('organization_id', ctx.organizationId)
        .order('display_order', { ascending: false });
      const existingKeys = new Set((existing ?? []).map(b => normalizeText(b.name)));
      const fresh = names.filter(n => !existingKeys.has(normalizeText(n)));
      if (fresh.length === 0) return { ok: true, mutated: false, data: { skipped: true, message: 'Các cấp đai đã tồn tại.' } };

      const startOrder = (existing?.[0]?.display_order ?? 0) + 1;
      const rows = fresh.map((name, index) => ({
        organization_id: ctx.organizationId,
        name,
        display_order: startOrder + index,
        is_active: args.is_active !== false,
      }));
      const { data: created, error } = await ctx.supabase.from('organization_belts').insert(rows).select('id, name, display_order');
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không thêm được cấp đai.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: `Thêm ${fresh.length} cấp đai`,
        summary: `Đã thêm cấp đai: ${fresh.join(', ')}.`,
        data: created,
        modules: ['belts'],
      };
    },
  },
  {
    name: 'update_belt',
    description: 'Sửa tên, trạng thái hoặc thứ tự cấp đai (đổi thứ tự qua RPC nguyên tử reorder_organization_belt).',
    parameters: {
      type: 'object',
      properties: {
        belt_id: { type: 'string' },
        name: { type: 'string' },
        display_order: { type: 'integer' },
        is_active: { type: 'boolean' },
      },
      required: ['belt_id'],
    },
    modules: ['belts'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.belt_id)) return { ok: false, error: 'Thiếu mã cấp đai hợp lệ.' };
      if (typeof args.display_order === 'number' && Number.isInteger(args.display_order)) {
        const { error } = await ctx.supabase.rpc('reorder_organization_belt', {
          p_org_id: ctx.organizationId,
          p_belt_id: args.belt_id,
          p_new_order: args.display_order,
        });
        if (error) return { ok: false, error: safeErrorMessage(error, 'Không sắp xếp được cấp đai.') };
      }
      const update: Record<string, unknown> = {};
      if (typeof args.name === 'string' && args.name.trim()) update.name = formatTitleCase(args.name);
      if (typeof args.is_active === 'boolean') update.is_active = args.is_active;
      if (Object.keys(update).length > 0) {
        const { error } = await ctx.supabase
          .from('organization_belts')
          .update(update)
          .eq('id', args.belt_id)
          .eq('organization_id', ctx.organizationId);
        if (error) return { ok: false, error: safeErrorMessage(error, 'Không cập nhật được cấp đai.') };
      }
      return { ok: true, mutated: true, outcome: 'updated', label: 'Cập nhật cấp đai', summary: 'Đã cập nhật cấp đai.', modules: ['belts'] };
    },
  },
  {
    name: 'delete_belt',
    description: 'Xóa cấp đai (tự chặn nếu đang có học viên sử dụng; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { belt_id: { type: 'string' } },
      required: ['belt_id'],
    },
    modules: ['belts'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.belt_id)) return { ok: false, error: 'Thiếu mã cấp đai hợp lệ.' };
      const { data: belt } = await ctx.supabase.from('organization_belts').select('id, name').eq('id', args.belt_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!belt) return { ok: false, error: 'Không tìm thấy cấp đai.' };
      const { count } = await ctx.supabase.from('students').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('current_belt_id', belt.id);
      if ((count ?? 0) > 0) return { ok: false, error: `Có ${count} học viên đang dùng đai "${belt.name}". Hãy ngừng kích hoạt thay vì xóa.` };
      return {
        ok: true,
        normalizedArgs: { belt_id: belt.id },
        preview: {
          title: `Xóa cấp đai "${belt.name}"`,
          summary: `Xóa vĩnh viễn cấp đai "${belt.name}".`,
          fields: [{ label: 'Cấp đai', value: belt.name }],
          confirmLabel: 'Xác nhận xóa',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.from('organization_belts').delete().eq('id', String(args.belt_id)).eq('organization_id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không xóa được cấp đai.') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa cấp đai', summary: 'Đã xóa cấp đai.', modules: ['belts'] };
    },
  },
];
