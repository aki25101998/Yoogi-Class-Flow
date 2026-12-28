import { isValidUuid, normalizeDateString, safeErrorMessage } from '../helpers';
import { hasPerm, isActiveCoach, type AssistantTool } from '../tool-registry';

export const attendanceTools: AssistantTool[] = [
  {
    name: 'coach_check_in_out',
    description: 'Check-in hoặc check-out ca dạy cho chính HLV đang đăng nhập (tự kiểm tra cửa sổ giờ ở database).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        operation: { type: 'string', enum: ['check_in', 'check_out'] },
        schedule_id: { type: 'string' },
        session_id: { type: 'string' },
      },
      required: ['class_id', 'date', 'operation'],
    },
    modules: ['attendance', 'schedules'],
    authorize: ctx => isActiveCoach(ctx),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      const op = args.operation === 'check_out' ? 'check_out' : 'check_in';
      if (!isValidUuid(args.class_id) || !date) return { ok: false, error: 'Thiếu mã lớp hoặc ngày ca dạy.' };

      const { data, error } = await ctx.supabase.rpc('record_coach_attendance', {
        p_org_id: ctx.organizationId,
        p_class_id: args.class_id,
        p_date: date,
        p_schedule_id: isValidUuid(args.schedule_id) ? args.schedule_id : null,
        p_session_id: isValidUuid(args.session_id) ? args.session_id : null,
        p_operation: op,
      });
      if (error || !data) return { ok: false, error: safeErrorMessage(error, 'Chưa ghi nhận được chấm công.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: op === 'check_in' ? 'Check-in ca dạy' : 'Check-out ca dạy',
        summary: `Đã ${op === 'check_in' ? 'check-in' : 'check-out'} thành công ca ngày ${date}.`,
        data,
        modules: ['attendance', 'schedules'],
      };
    },
  },
  {
    name: 'request_coach_attendance',
    description: 'Gửi yêu cầu bổ sung hoặc điều chỉnh công cho ca dạy của chính HLV đang đăng nhập.',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        date: { type: 'string' },
        reason: { type: 'string' },
        schedule_id: { type: 'string' },
        session_id: { type: 'string' },
      },
      required: ['class_id', 'date', 'reason'],
    },
    modules: ['attendance'],
    authorize: ctx => isActiveCoach(ctx),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '';
      if (!isValidUuid(args.class_id) || !date || !reason) return { ok: false, error: 'Thiếu lớp, ngày hoặc lý do yêu cầu.' };

      const { error } = await ctx.supabase.rpc('request_coach_attendance', {
        p_org_id: ctx.organizationId,
        p_class_id: args.class_id,
        p_date: date,
        p_schedule_id: isValidUuid(args.schedule_id) ? args.schedule_id : null,
        p_session_id: isValidUuid(args.session_id) ? args.session_id : null,
        p_reason: reason,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không gửi được yêu cầu bổ sung công.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: 'Yêu cầu bổ sung công',
        summary: `Đã gửi yêu cầu bổ sung công cho ca ngày ${date}.`,
        modules: ['attendance'],
      };
    },
  },
  {
    name: 'save_student_attendance',
    description: 'Lưu điểm danh học viên cho một ca dạy thực tế (cần session_id; HLV phải đã check-in ca đó hoặc có quyền manage_attendance).',
    parameters: {
      type: 'object',
      properties: {
        session_id: { type: 'string' },
        records: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              student_id: { type: 'string' },
              status: { type: 'string', enum: ['present', 'absent', 'late', 'excused'] },
              note: { type: 'string' },
            },
            required: ['student_id', 'status'],
          },
        },
      },
      required: ['session_id', 'records'],
    },
    modules: ['attendance'],
    authorize: ctx => hasPerm(ctx, 'manage_attendance') || isActiveCoach(ctx),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.session_id)) return { ok: false, error: 'Thiếu session_id ca dạy thực tế.' };
      const records = Array.isArray(args.records) ? args.records : [];
      if (records.length === 0) return { ok: false, error: 'Danh sách điểm danh đang trống.' };
      const { error } = await ctx.supabase.rpc('save_student_attendance', {
        p_organization_id: ctx.organizationId,
        p_session_id: args.session_id,
        p_records: records,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không lưu được điểm danh học viên.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: 'Điểm danh học viên',
        summary: `Đã lưu điểm danh cho ${records.length} học viên.`,
        modules: ['attendance'],
      };
    },
  },
  {
    name: 'prepare_coach_attendance',
    description: 'Mở ca dạy thực tế từ một lịch định kỳ để quản lý có thể duyệt công hoặc điểm danh.',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        date: { type: 'string' },
        schedule_id: { type: 'string' },
      },
      required: ['class_id', 'date', 'schedule_id'],
    },
    modules: ['attendance', 'schedules'],
    authorize: ctx => hasPerm(ctx, 'manage_attendance'),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      if (!isValidUuid(args.class_id) || !isValidUuid(args.schedule_id) || !date) {
        return { ok: false, error: 'Thiếu mã lớp, lịch dạy hoặc ngày hợp lệ.' };
      }
      const { data: sessionId, error } = await ctx.supabase.rpc('prepare_coach_attendance', {
        p_org_id: ctx.organizationId,
        p_class_id: args.class_id,
        p_date: date,
        p_schedule_id: args.schedule_id,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không mở được ca dạy.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: `Mở ca ngày ${date}`,
        summary: `Đã tạo ca thực tế ngày ${date}.`,
        data: { session_id: sessionId },
        modules: ['attendance', 'schedules'],
      };
    },
  },
  {
    name: 'review_coach_attendance',
    description: 'Duyệt, từ chối hoặc điều chỉnh công HLV (yêu cầu xác nhận; HLV trưởng không phải admin không thể tự duyệt công chính mình).',
    parameters: {
      type: 'object',
      properties: {
        assignment_id: { type: 'string', description: 'ID dòng session_coaches (lấy từ get_attendance_summary).' },
        revision: { type: 'integer', description: 'Số revision hiện tại của phân công.' },
        decision: { type: 'string', enum: ['approve', 'reject'] },
        outcome: { type: 'string', enum: ['checked_in', 'absent', 'excused'] },
        check_in: { type: 'string', description: 'ISO timestamp (tùy chọn).' },
        check_out: { type: 'string', description: 'ISO timestamp (tùy chọn).' },
        reason: { type: 'string' },
      },
      required: ['assignment_id', 'revision', 'decision', 'outcome'],
    },
    modules: ['attendance', 'payroll'],
    authorize: ctx => hasPerm(ctx, 'manage_attendance'),
    resolveRisk: () => ({ mode: 'confirm', category: 'attendance_review' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.assignment_id) || typeof args.revision !== 'number') {
        return { ok: false, error: 'Thiếu assignment_id hoặc revision.' };
      }
      const { data: row } = await ctx.supabase
        .from('session_coaches')
        .select('id, coach_id, status, approval_status, revision, check_in_at, check_out_at, class_sessions(date, venue_classes(name)), coaches(nickname, organization_members(profiles(name)))')
        .eq('organization_id', ctx.organizationId)
        .eq('id', args.assignment_id)
        .maybeSingle();
      if (!row) return { ok: false, error: 'Không tìm thấy dòng chấm công HLV.' };
      if (!ctx.isAdminOrOwner && ctx.coachId && row.coach_id === ctx.coachId) {
        return { ok: false, error: 'Bạn không thể tự duyệt hoặc điều chỉnh công của chính mình.' };
      }
      const session = row.class_sessions as unknown as { date?: string; venue_classes?: { name?: string } } | null;
      const coach = row.coaches as unknown as { nickname?: string; organization_members?: { profiles?: { name?: string } } } | null;
      const coachName = coach?.nickname || coach?.organization_members?.profiles?.name || 'HLV';
      return {
        ok: true,
        normalizedArgs: {
          assignment_id: row.id,
          revision: args.revision,
          decision: args.decision === 'reject' ? 'reject' : 'approve',
          outcome: ['checked_in', 'absent', 'excused'].includes(String(args.outcome)) ? args.outcome : 'checked_in',
          check_in: typeof args.check_in === 'string' && args.check_in.trim() ? args.check_in.trim() : null,
          check_out: typeof args.check_out === 'string' && args.check_out.trim() ? args.check_out.trim() : null,
          reason: typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '',
        },
        preview: {
          title: `${args.decision === 'reject' ? 'Từ chối' : 'Duyệt'} công — ${coachName}`,
          summary: `Ca ${session?.venue_classes?.name ?? ''} ngày ${session?.date ?? ''} → ${args.decision === 'reject' ? 'Từ chối' : String(args.outcome)}.`,
          fields: [
            { label: 'HLV', value: coachName },
            { label: 'Ca dạy', value: `${session?.venue_classes?.name ?? ''} · ${session?.date ?? ''}` },
            { label: 'Quyết định', value: `${args.decision === 'reject' ? 'Từ chối' : 'Duyệt'} (${String(args.outcome)})` },
            ...(typeof args.reason === 'string' && args.reason.trim() ? [{ label: 'Lý do', value: args.reason.trim() }] : []),
          ],
          warning: 'Kết quả duyệt công ảnh hưởng trực tiếp tới kỳ lương HLV.',
          confirmLabel: args.decision === 'reject' ? 'Xác nhận từ chối' : 'Xác nhận duyệt công',
        },
      };
    },
    async execute(ctx, args) {
      if (!ctx.isAdminOrOwner && ctx.coachId) {
        const { data: row } = await ctx.supabase
          .from('session_coaches')
          .select('coach_id')
          .eq('organization_id', ctx.organizationId)
          .eq('id', String(args.assignment_id))
          .maybeSingle();
        if (row && row.coach_id === ctx.coachId) {
          return { ok: false, error: 'Bạn không thể tự duyệt hoặc điều chỉnh công của chính mình.' };
        }
      }
      const { error } = await ctx.supabase.rpc('review_coach_attendance', {
        p_org_id: ctx.organizationId,
        p_assignment_id: String(args.assignment_id),
        p_revision: Number(args.revision),
        p_decision: String(args.decision),
        p_outcome: String(args.outcome),
        p_check_in: (args.check_in as string | null) ?? null,
        p_check_out: (args.check_out as string | null) ?? null,
        p_reason: String(args.reason ?? ''),
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không lưu được kết quả duyệt công.') };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Duyệt công HLV', summary: 'Đã lưu kết quả duyệt công HLV.', modules: ['attendance', 'payroll'] };
    },
  },
];
