import { formatTitleCase, formatVnd, isValidUuid, normalizePlaceKey, safeErrorMessage } from '../helpers';
import type { AssistantTool } from '../tool-registry';

export const venuesClassesTools: AssistantTool[] = [
  {
    name: 'create_venue',
    description: 'Tạo cơ sở / chi nhánh mới. Máy chủ tự kiểm tra trùng tên không dấu trước khi tạo.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên cơ sở (bắt buộc).' },
        address: { type: 'string', description: 'Địa chỉ cơ sở (tùy chọn).' },
      },
      required: ['name'],
    },
    modules: ['venues'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const name = typeof args.name === 'string' ? formatTitleCase(args.name) : '';
      const address = typeof args.address === 'string' ? args.address.trim() : '';
      if (!name) return { ok: false, error: 'Tên cơ sở không được để trống.' };

      const key = normalizePlaceKey(name);
      const { data: existing } = await ctx.supabase
        .from('venues')
        .select('id, name, address, status')
        .eq('organization_id', ctx.organizationId);
      const matched = (existing ?? []).find(v => normalizePlaceKey(v.name) === key);
      if (matched) {
        return {
          ok: true,
          mutated: false,
          data: { already_exists: true, venue: matched },
          entityRefs: [{ kind: 'venue', id: matched.id, label: matched.name }],
        };
      }

      const { data: created, error } = await ctx.supabase
        .from('venues')
        .insert({ organization_id: ctx.organizationId, name, address, status: 'active' })
        .select('id, name, address, status')
        .single();
      if (error || !created) return { ok: false, error: safeErrorMessage(error, 'Không tạo được cơ sở.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: created.name,
        summary: `Đã tạo cơ sở "${created.name}".`,
        modules: ['venues'],
        data: { venue: created },
        entityRefs: [{ kind: 'venue', id: created.id, label: created.name }],
      };
    },
  },
  {
    name: 'update_venue',
    description: 'Cập nhật tên, địa chỉ hoặc trạng thái cơ sở.',
    parameters: {
      type: 'object',
      properties: {
        venue_id: { type: 'string' },
        name: { type: 'string' },
        address: { type: 'string' },
        status: { type: 'string', enum: ['active', 'inactive'] },
      },
      required: ['venue_id'],
    },
    modules: ['venues'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.venue_id)) return { ok: false, error: 'Thiếu mã cơ sở hợp lệ.' };
      const update: Record<string, unknown> = {};
      if (typeof args.name === 'string' && args.name.trim()) update.name = formatTitleCase(args.name);
      if (typeof args.address === 'string') update.address = args.address.trim();
      if (args.status === 'active' || args.status === 'inactive') update.status = args.status;
      if (Object.keys(update).length === 0) return { ok: false, error: 'Chưa có thông tin nào cần cập nhật.' };

      const { data: updated, error } = await ctx.supabase
        .from('venues')
        .update(update)
        .eq('id', args.venue_id)
        .eq('organization_id', ctx.organizationId)
        .select('id, name, address, status')
        .maybeSingle();
      if (error || !updated) return { ok: false, error: safeErrorMessage(error, 'Không tìm thấy hoặc không cập nhật được cơ sở.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: updated.name,
        summary: `Đã cập nhật cơ sở "${updated.name}".`,
        modules: ['venues'],
        data: { venue: updated },
        entityRefs: [{ kind: 'venue', id: updated.id, label: updated.name }],
      };
    },
  },
  {
    name: 'create_class',
    description: 'Tạo lớp học mới (luôn khởi tạo ở trạng thái inactive; sau khi gắn lịch định kỳ hãy gọi update_class để kích hoạt active).',
    parameters: {
      type: 'object',
      properties: {
        venue_id: { type: 'string' },
        name: { type: 'string' },
        default_tuition_fee: { type: 'number', description: 'Học phí mặc định (nếu > 0 sẽ cần xác nhận).' },
      },
      required: ['venue_id', 'name'],
    },
    modules: ['classes'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: (_ctx, args) => (Number(args.default_tuition_fee ?? 0) > 0
      ? { mode: 'confirm', category: 'finance' }
      : { mode: 'auto' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.venue_id) || typeof args.name !== 'string' || !args.name.trim()) {
        return { ok: false, error: 'Cần cơ sở và tên lớp hợp lệ.' };
      }
      const fee = Math.max(0, Math.round(Number(args.default_tuition_fee ?? 0)));
      const { data: venue } = await ctx.supabase.from('venues').select('id, name').eq('id', args.venue_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!venue) return { ok: false, error: 'Cơ sở không tồn tại trong trung tâm.' };
      const className = formatTitleCase(args.name);
      return {
        ok: true,
        normalizedArgs: { venue_id: venue.id, name: className, default_tuition_fee: fee },
        preview: {
          title: `Tạo lớp "${className}" kèm học phí mặc định`,
          summary: `Tạo lớp tại ${venue.name} với học phí mặc định ${formatVnd(fee)}.`,
          fields: [
            { label: 'Cơ sở', value: venue.name },
            { label: 'Tên lớp', value: className },
            { label: 'Học phí mặc định', value: formatVnd(fee) },
            { label: 'Trạng thái ban đầu', value: 'Tạm ngưng (gắn lịch trước khi kích hoạt)' },
          ],
          confirmLabel: 'Tạo lớp',
        },
      };
    },
    async execute(ctx, args) {
      if (!isValidUuid(args.venue_id)) return { ok: false, error: 'Thiếu mã cơ sở hợp lệ.' };
      const name = typeof args.name === 'string' ? formatTitleCase(args.name) : '';
      if (!name) return { ok: false, error: 'Tên lớp không được để trống.' };
      const fee = Math.max(0, Math.round(Number(args.default_tuition_fee ?? 0)));
      const { data: venue } = await ctx.supabase.from('venues').select('id, name').eq('id', args.venue_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!venue) return { ok: false, error: 'Cơ sở không tồn tại trong trung tâm.' };

      const { data: created, error } = await ctx.supabase
        .from('venue_classes')
        .insert({
          organization_id: ctx.organizationId,
          venue_id: venue.id,
          name,
          status: 'inactive',
          default_tuition_fee: fee,
          start_time: '18:00',
          end_time: '20:00',
        })
        .select('id, name, venue_id, status, default_tuition_fee')
        .single();
      if (error || !created) return { ok: false, error: safeErrorMessage(error, 'Không tạo được lớp học.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: created.name,
        summary: `Đã tạo lớp "${created.name}" tại ${venue.name} (tạm ngưng — hãy gắn lịch để kích hoạt).`,
        modules: ['classes'],
        data: { class: created },
        entityRefs: [{ kind: 'class', id: created.id, label: created.name }],
      };
    },
  },
  {
    name: 'update_class',
    description: 'Cập nhật tên, cơ sở, trạng thái hoặc học phí mặc định của lớp học. Chuyển sang active yêu cầu lớp có ít nhất 1 lịch active. Thay đổi học phí mặc định sẽ yêu cầu xác nhận.',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        name: { type: 'string' },
        venue_id: { type: 'string' },
        status: { type: 'string', enum: ['active', 'inactive'] },
        default_tuition_fee: { type: 'number' },
      },
      required: ['class_id'],
    },
    modules: ['classes'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: (_ctx, args) => (args.default_tuition_fee !== undefined
      ? { mode: 'confirm', category: 'finance' }
      : { mode: 'auto' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.class_id)) return { ok: false, error: 'Thiếu mã lớp hợp lệ.' };
      const { data: cls } = await ctx.supabase
        .from('venue_classes')
        .select('id, name, venue_id, status, default_tuition_fee')
        .eq('id', args.class_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!cls) return { ok: false, error: 'Không tìm thấy lớp học.' };
      const newFee = Math.max(0, Math.round(Number(args.default_tuition_fee ?? cls.default_tuition_fee ?? 0)));
      const oldFee = Number(cls.default_tuition_fee ?? 0);
      const nextClassName = typeof args.name === 'string' && args.name.trim() ? formatTitleCase(args.name) : cls.name;
      return {
        ok: true,
        normalizedArgs: { ...args, class_id: cls.id, ...(typeof args.name === 'string' && args.name.trim() ? { name: nextClassName } : {}), default_tuition_fee: newFee },
        preview: {
          title: `Cập nhật lớp "${cls.name}"`,
          summary: `Thay đổi học phí mặc định từ ${formatVnd(oldFee)} → ${formatVnd(newFee)}.`,
          fields: [
            { label: 'Lớp học', value: nextClassName },
            { label: 'Học phí mặc định', before: formatVnd(oldFee), value: formatVnd(newFee) },
            ...(args.status ? [{ label: 'Trạng thái', before: cls.status, value: String(args.status) }] : []),
          ],
          confirmLabel: 'Cập nhật học phí lớp',
        },
      };
    },
    async execute(ctx, args) {
      if (!isValidUuid(args.class_id)) return { ok: false, error: 'Thiếu mã lớp hợp lệ.' };
      const { data: cls } = await ctx.supabase
        .from('venue_classes')
        .select('id, name, venue_id, status, default_tuition_fee')
        .eq('id', args.class_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!cls) return { ok: false, error: 'Không tìm thấy lớp học.' };

      const update: Record<string, unknown> = {};
      if (typeof args.name === 'string' && args.name.trim()) update.name = formatTitleCase(args.name);
      if (isValidUuid(args.venue_id)) {
        const { data: v } = await ctx.supabase.from('venues').select('id').eq('id', args.venue_id).eq('organization_id', ctx.organizationId).maybeSingle();
        if (!v) return { ok: false, error: 'Cơ sở mới không thuộc trung tâm.' };
        update.venue_id = v.id;
      }
      if (args.status === 'active') {
        const { data: activeSchedules } = await ctx.supabase
          .from('schedules')
          .select('id')
          .eq('organization_id', ctx.organizationId)
          .eq('class_id', cls.id)
          .eq('status', 'active')
          .limit(1);
        if (!activeSchedules?.length) {
          return { ok: false, error: 'Lớp đang hoạt động cần có ít nhất một lịch học đang hoạt động.' };
        }
        update.status = 'active';
      } else if (args.status === 'inactive') {
        update.status = 'inactive';
      }
      if (args.default_tuition_fee !== undefined) {
        update.default_tuition_fee = Math.max(0, Math.round(Number(args.default_tuition_fee) || 0));
      }
      if (Object.keys(update).length === 0) return { ok: false, error: 'Chưa có thông tin cần cập nhật.' };

      const { error } = await ctx.supabase
        .from('venue_classes')
        .update(update)
        .eq('id', cls.id)
        .eq('organization_id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không cập nhật được lớp học.') };
      const finalName = String(update.name ?? cls.name);
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: finalName,
        summary: `Đã cập nhật lớp "${finalName}"${update.status === 'active' ? ' (đang hoạt động)' : ''}.`,
        modules: ['classes'],
        entityRefs: [{ kind: 'class', id: cls.id, label: finalName }],
      };
    },
  },
  {
    name: 'assign_coach_to_class',
    description: 'Phân công một HLV đang hoạt động vào lớp học (mỗi lớp tối đa 1 HEAD_COACH).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        coach_id: { type: 'string' },
        role: { type: 'string', enum: ['HEAD_COACH', 'ASSISTANT_COACH'] },
      },
      required: ['class_id', 'coach_id', 'role'],
    },
    modules: ['classes', 'coaches'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.class_id) || !isValidUuid(args.coach_id)) return { ok: false, error: 'Thiếu mã lớp hoặc mã HLV.' };
      const role = args.role === 'HEAD_COACH' ? 'HEAD_COACH' : 'ASSISTANT_COACH';
      const [clsRes, coachRes] = await Promise.all([
        ctx.supabase.from('venue_classes').select('id, name').eq('id', args.class_id).eq('organization_id', ctx.organizationId).maybeSingle(),
        ctx.supabase.from('coaches').select('id, status, nickname, organization_members(profiles(name))').eq('id', args.coach_id).eq('organization_id', ctx.organizationId).maybeSingle(),
      ]);
      if (!clsRes.data) return { ok: false, error: 'Không tìm thấy lớp học.' };
      if (!coachRes.data || coachRes.data.status !== 'active') return { ok: false, error: 'HLV không tồn tại hoặc đang ngừng hoạt động.' };

      const { error } = await ctx.supabase.from('class_coaches').insert({
        organization_id: ctx.organizationId,
        class_id: clsRes.data.id,
        coach_id: coachRes.data.id,
        role,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không thể phân công HLV (có thể lớp đã có HLV trưởng hoặc HLV đã ở trong lớp).') };
      const member = coachRes.data.organization_members as unknown as { profiles?: { name?: string } } | null;
      const coachName = coachRes.data.nickname || member?.profiles?.name || 'HLV';
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: `${coachName} → ${clsRes.data.name}`,
        summary: `Đã phân công ${coachName} làm ${role === 'HEAD_COACH' ? 'HLV trưởng' : 'HLV phụ'} lớp "${clsRes.data.name}".`,
        modules: ['classes'],
      };
    },
  },
  {
    name: 'change_class_coach_role',
    description: 'Đổi vai trò của HLV đang phụ trách trong lớp (chuyển lên HEAD_COACH thực hiện nguyên tử qua swap_class_head_coach).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        coach_id: { type: 'string' },
        role: { type: 'string', enum: ['HEAD_COACH', 'ASSISTANT_COACH'] },
      },
      required: ['class_id', 'coach_id', 'role'],
    },
    modules: ['classes'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.class_id) || !isValidUuid(args.coach_id)) return { ok: false, error: 'Thiếu mã lớp hoặc mã HLV.' };
      if (args.role === 'HEAD_COACH') {
        const { error } = await ctx.supabase.rpc('swap_class_head_coach', {
          p_org_id: ctx.organizationId,
          p_class_id: args.class_id,
          p_coach_id: args.coach_id,
        });
        if (error) return { ok: false, error: safeErrorMessage(error, 'Không đổi được HLV trưởng.') };
      } else {
        const { data, error } = await ctx.supabase
          .from('class_coaches')
          .update({ role: 'ASSISTANT_COACH', updated_at: new Date().toISOString() })
          .eq('organization_id', ctx.organizationId)
          .eq('class_id', args.class_id)
          .eq('coach_id', args.coach_id)
          .select('id');
        if (error || !data?.length) return { ok: false, error: safeErrorMessage(error, 'Không tìm thấy phân công HLV trong lớp.') };
      }
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: 'Đổi vai trò HLV trong lớp',
        summary: `Đã chuyển vai trò sang ${args.role === 'HEAD_COACH' ? 'HLV trưởng' : 'HLV phụ'}.`,
        modules: ['classes'],
      };
    },
  },
  {
    name: 'remove_coach_from_class',
    description: 'Gỡ HLV khỏi lớp học (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        coach_id: { type: 'string' },
      },
      required: ['class_id', 'coach_id'],
    },
    modules: ['classes'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.class_id) || !isValidUuid(args.coach_id)) return { ok: false, error: 'Thiếu mã lớp hoặc mã HLV.' };
      const [clsRes, coachRes] = await Promise.all([
        ctx.supabase.from('venue_classes').select('id, name').eq('id', args.class_id).eq('organization_id', ctx.organizationId).maybeSingle(),
        ctx.supabase.from('coaches').select('id, nickname, organization_members(profiles(name))').eq('id', args.coach_id).eq('organization_id', ctx.organizationId).maybeSingle(),
      ]);
      if (!clsRes.data || !coachRes.data) return { ok: false, error: 'Không tìm thấy lớp hoặc HLV.' };
      const member = coachRes.data.organization_members as unknown as { profiles?: { name?: string } } | null;
      const coachName = coachRes.data.nickname || member?.profiles?.name || 'HLV';
      return {
        ok: true,
        normalizedArgs: { class_id: clsRes.data.id, coach_id: coachRes.data.id },
        preview: {
          title: `Gỡ HLV khỏi lớp "${clsRes.data.name}"`,
          summary: `Gỡ ${coachName} khỏi lớp "${clsRes.data.name}".`,
          fields: [
            { label: 'Lớp học', value: clsRes.data.name },
            { label: 'HLV', value: coachName },
          ],
          confirmLabel: 'Xác nhận gỡ',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase
        .from('class_coaches')
        .delete()
        .eq('organization_id', ctx.organizationId)
        .eq('class_id', String(args.class_id))
        .eq('coach_id', String(args.coach_id));
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không gỡ được HLV khỏi lớp.') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Gỡ HLV khỏi lớp', summary: 'Đã gỡ HLV khỏi lớp học.', modules: ['classes'] };
    },
  },
];
