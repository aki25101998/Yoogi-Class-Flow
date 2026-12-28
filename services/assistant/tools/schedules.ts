import {
  deterministicUuid,
  formatDayList,
  isValidUuid,
  normalizeDateString,
  normalizeTime,
  normalizeVietnameseDayOfWeek,
  safeErrorMessage,
} from '../helpers';
import { hasPerm, type AssistantTool } from '../tool-registry';

export const scheduleTools: AssistantTool[] = [
  {
    name: 'save_recurring_schedule',
    description: 'Tạo hoặc cập nhật lịch dạy định kỳ. Khi sửa (có schedule_id), days chỉ có 1 ngày. Phân biệt coaches bỏ trống (giữ nguyên HLV cũ khi sửa) với coaches=[] (để trống/chưa gán HLV).',
    parameters: {
      type: 'object',
      properties: {
        schedule_id: { type: 'string', description: 'Chỉ truyền khi sửa lịch hiện có.' },
        class_id: { type: 'string' },
        venue_id: { type: 'string' },
        days_of_week: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Danh sách thứ (CN=0, T2=1, T3=2, T4=3, T5=4, T6=5, T7=6).',
        },
        start_time: { type: 'string', description: 'HH:MM (24h).' },
        end_time: { type: 'string', description: 'HH:MM (24h).' },
        coach_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Danh sách UUID HLV (truyền [] nếu chưa chọn HLV; bỏ qua field này khi sửa để giữ HLV cũ).',
        },
        effective_from: { type: 'string', description: 'YYYY-MM-DD (tùy chọn).' },
        effective_until: { type: 'string', description: 'YYYY-MM-DD (tùy chọn).' },
      },
      required: ['days_of_week', 'start_time', 'end_time'],
    },
    modules: ['schedules', 'classes'],
    authorize: ctx => hasPerm(ctx, 'manage_schedule'),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const start = typeof args.start_time === 'string' ? normalizeTime(args.start_time) : null;
      const end = typeof args.end_time === 'string' ? normalizeTime(args.end_time) : null;
      if (!start || !end) return { ok: false, error: 'Giờ bắt đầu/kết thúc không hợp lệ (dùng HH:MM).' };
      const rawDays = Array.isArray(args.days_of_week) ? args.days_of_week : [];
      const days = [...new Set(rawDays.map(normalizeVietnameseDayOfWeek).filter((d): d is number => d !== null))];
      if (days.length === 0) return { ok: false, error: 'Cần ít nhất 1 ngày hợp lệ (CN=0, T2=1..T7=6).' };
      if (isValidUuid(args.schedule_id) && days.length !== 1) {
        return { ok: false, error: 'Khi cập nhật lịch hiện có, chỉ truyền đúng 1 ngày trong tuần.' };
      }

      const coaches = Array.isArray(args.coach_ids)
        ? args.coach_ids.filter(isValidUuid)
        : (isValidUuid(args.schedule_id) ? null : []);
      const effFrom = typeof args.effective_from === 'string' ? normalizeDateString(args.effective_from) : null;
      const effUntil = typeof args.effective_until === 'string' ? normalizeDateString(args.effective_until) : null;

      const { error } = await ctx.supabase.rpc('save_recurring_schedule', {
        p_org_id: ctx.organizationId,
        p_schedule_id: isValidUuid(args.schedule_id) ? args.schedule_id : null,
        p_class_id: isValidUuid(args.class_id) ? args.class_id : null,
        p_venue_id: isValidUuid(args.venue_id) ? args.venue_id : null,
        p_days: days,
        p_start: start,
        p_end: end,
        p_coaches: coaches,
        p_effective_from: effFrom,
        p_effective_until: effUntil,
        p_keep_dates: isValidUuid(args.schedule_id) && !effFrom && !effUntil,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không lưu được lịch định kỳ.') };
      return {
        ok: true,
        mutated: true,
        outcome: isValidUuid(args.schedule_id) ? 'updated' : 'created',
        label: `Lịch ${formatDayList(days)}`,
        summary: `Đã ${isValidUuid(args.schedule_id) ? 'cập nhật' : 'tạo'} lịch ${formatDayList(days)}, ${start}–${end}.`,
        modules: ['schedules', 'classes'],
      };
    },
  },
  {
    name: 'archive_recurring_schedule',
    description: 'Ngừng/lưu trữ một lịch dạy định kỳ (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { schedule_id: { type: 'string' } },
      required: ['schedule_id'],
    },
    modules: ['schedules'],
    authorize: ctx => hasPerm(ctx, 'manage_schedule'),
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.schedule_id)) return { ok: false, error: 'Thiếu mã lịch hợp lệ.' };
      const { data: sch } = await ctx.supabase
        .from('schedules')
        .select('id, day_of_week, start_time, end_time, venue_classes(name), venues(name)')
        .eq('organization_id', ctx.organizationId)
        .eq('id', args.schedule_id)
        .maybeSingle();
      if (!sch) return { ok: false, error: 'Không tìm thấy lịch dạy.' };
      const cls = sch.venue_classes as unknown as { name?: string } | null;
      const venue = sch.venues as unknown as { name?: string } | null;
      return {
        ok: true,
        normalizedArgs: { schedule_id: sch.id },
        preview: {
          title: 'Ngừng lịch dạy định kỳ',
          summary: `Ngừng lịch ${formatDayList([sch.day_of_week])} (${sch.start_time}–${sch.end_time}) của lớp ${cls?.name ?? ''}.`,
          fields: [
            { label: 'Lớp', value: cls?.name ?? 'Không rõ' },
            { label: 'Cơ sở', value: venue?.name ?? 'Không rõ' },
            { label: 'Khung giờ', value: `${formatDayList([sch.day_of_week])}, ${sch.start_time}–${sch.end_time}` },
          ],
          confirmLabel: 'Xác nhận ngừng lịch',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.rpc('archive_recurring_schedule', {
        p_org_id: ctx.organizationId,
        p_schedule_id: String(args.schedule_id),
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không ngừng được lịch dạy.') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Ngừng lịch định kỳ', summary: 'Đã ngừng lịch dạy định kỳ.', modules: ['schedules'] };
    },
  },
  {
    name: 'create_or_reschedule_extra_session',
    description: 'Tạo ca dạy phát sinh/dạy bù (lớp phải active, bắt buộc ít nhất 1 HLV active và lý do). Nếu truyền previous_date để dời giờ/hủy ca cũ thì sẽ yêu cầu xác nhận.',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        start_time: { type: 'string', description: 'HH:MM' },
        end_time: { type: 'string', description: 'HH:MM' },
        coach_ids: { type: 'array', items: { type: 'string' }, description: 'Bắt buộc ít nhất 1 UUID HLV active.' },
        reason: { type: 'string', description: 'Lý do tạo ca / đổi giờ (<= 500 ký tự).' },
        previous_date: { type: 'string' },
        previous_schedule_id: { type: 'string' },
        previous_session_id: { type: 'string' },
      },
      required: ['class_id', 'date', 'start_time', 'end_time', 'coach_ids', 'reason'],
    },
    modules: ['schedules', 'attendance'],
    authorize: ctx => hasPerm(ctx, 'manage_schedule'),
    resolveRisk: (_ctx, args) => (args.previous_date
      ? { mode: 'confirm', category: 'attendance_review' }
      : { mode: 'auto' }),
    async preview(_ctx, args) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      const start = typeof args.start_time === 'string' ? normalizeTime(args.start_time) : null;
      const end = typeof args.end_time === 'string' ? normalizeTime(args.end_time) : null;
      const prevDate = typeof args.previous_date === 'string' ? normalizeDateString(args.previous_date) : null;
      const coaches = Array.isArray(args.coach_ids) ? args.coach_ids.filter(isValidUuid) : [];
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '';
      if (!isValidUuid(args.class_id) || !date || !start || !end || coaches.length === 0 || !reason) {
        return { ok: false, error: 'Cần lớp active, ngày/giờ hợp lệ, ít nhất 1 HLV active và lý do.' };
      }
      return {
        ok: true,
        normalizedArgs: { ...args, date, start_time: start, end_time: end, previous_date: prevDate, coach_ids: coaches, reason },
        preview: {
          title: 'Dời giờ ca dạy (hủy ca cũ & tạo ca mới)',
          summary: `Hủy ca ngày ${prevDate ?? ''} và tạo ca mới ${date} (${start}–${end}).`,
          fields: [
            { label: 'Ngày ca cũ', value: prevDate ?? 'Không rõ' },
            { label: 'Lịch mới', value: `${date}, ${start}–${end}` },
            { label: 'Lý do', value: reason },
          ],
          warning: 'Ca cũ sẽ chuyển sang trạng thái đã hủy.',
          confirmLabel: 'Xác nhận dời giờ',
        },
      };
    },
    async execute(ctx, args, meta) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      const start = typeof args.start_time === 'string' ? normalizeTime(args.start_time) : null;
      const end = typeof args.end_time === 'string' ? normalizeTime(args.end_time) : null;
      const coaches = Array.isArray(args.coach_ids) ? args.coach_ids.filter(isValidUuid) : [];
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '';
      if (!isValidUuid(args.class_id) || !date || !start || !end || coaches.length === 0 || !reason) {
        return { ok: false, error: 'Cần lớp active, ngày/giờ hợp lệ, ít nhất 1 HLV active và lý do.' };
      }
      const prevDate = typeof args.previous_date === 'string' ? normalizeDateString(args.previous_date) : null;
      const requestUuid = prevDate ? meta.requestId : deterministicUuid(`${meta.requestId}:${meta.callIndex}`);
      const { data: sessionId, error } = await ctx.supabase.rpc('create_extra_class_occurrence', {
        p_org_id: ctx.organizationId,
        p_class_id: args.class_id,
        p_date: date,
        p_start: start,
        p_end: end,
        p_coaches: coaches,
        p_request_id: requestUuid,
        p_reason: reason,
        p_previous_date: prevDate,
        p_previous_schedule: isValidUuid(args.previous_schedule_id) ? args.previous_schedule_id : null,
        p_previous_session: isValidUuid(args.previous_session_id) ? args.previous_session_id : null,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tạo được ca phát sinh.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: `Ca dạy ${date} ${start}–${end}`,
        summary: prevDate ? `Đã dời ca từ ${prevDate} sang ${date} (${start}–${end}).` : `Đã tạo ca phát sinh ngày ${date} (${start}–${end}).`,
        data: { session_id: sessionId },
        modules: ['schedules', 'attendance'],
      };
    },
  },
  {
    name: 'cancel_session',
    description: 'Hủy một buổi học (yêu cầu xác nhận và bắt buộc lý do).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        date: { type: 'string' },
        schedule_id: { type: 'string' },
        session_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['class_id', 'date', 'reason'],
    },
    modules: ['schedules', 'attendance'],
    authorize: ctx => hasPerm(ctx, 'manage_schedule'),
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(_ctx, args) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '';
      if (!isValidUuid(args.class_id) || !date || !reason) return { ok: false, error: 'Thiếu lớp, ngày hoặc lý do hủy ca.' };
      return {
        ok: true,
        normalizedArgs: { ...args, date, reason },
        preview: {
          title: `Hủy ca dạy ngày ${date}`,
          summary: `Hủy buổi học ngày ${date} với lý do: ${reason}.`,
          fields: [
            { label: 'Ngày', value: date },
            { label: 'Lý do', value: reason },
          ],
          confirmLabel: 'Xác nhận hủy ca',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.rpc('change_class_occurrence', {
        p_org_id: ctx.organizationId,
        p_class_id: String(args.class_id),
        p_date: String(args.date),
        p_schedule_id: isValidUuid(args.schedule_id) ? args.schedule_id : null,
        p_session_id: isValidUuid(args.session_id) ? args.session_id : null,
        p_operation: 'cancel',
        p_replacement: null,
        p_reason: String(args.reason),
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không hủy được ca dạy.') };
      return { ok: true, mutated: true, outcome: 'deleted', label: `Hủy ca ${args.date}`, summary: `Đã hủy ca dạy ngày ${args.date}.`, modules: ['schedules', 'attendance'] };
    },
  },
  {
    name: 'substitute_session_coach',
    description: 'Đổi HLV dạy thay cho một buổi học chưa bắt đầu chấm công (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        date: { type: 'string' },
        replacement_coach_id: { type: 'string' },
        schedule_id: { type: 'string' },
        session_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['class_id', 'date', 'replacement_coach_id', 'reason'],
    },
    modules: ['schedules', 'attendance'],
    authorize: ctx => hasPerm(ctx, 'manage_schedule'),
    resolveRisk: () => ({ mode: 'confirm', category: 'attendance_review' }),
    async preview(ctx, args) {
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : null;
      const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : '';
      if (!isValidUuid(args.class_id) || !isValidUuid(args.replacement_coach_id) || !date || !reason) {
        return { ok: false, error: 'Thiếu thông tin đổi HLV dạy thay hoặc lý do.' };
      }
      const { data: coach } = await ctx.supabase
        .from('coaches')
        .select('id, nickname, organization_members(profiles(name))')
        .eq('id', args.replacement_coach_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      const member = coach?.organization_members as unknown as { profiles?: { name?: string } } | null;
      const coachName = coach?.nickname || member?.profiles?.name || args.replacement_coach_id;
      return {
        ok: true,
        normalizedArgs: { ...args, date, reason },
        preview: {
          title: `Đổi HLV dạy thay ngày ${date}`,
          summary: `Phân công ${coachName} dạy thay ngày ${date}.`,
          fields: [
            { label: 'Ngày', value: date },
            { label: 'HLV dạy thay', value: coachName },
            { label: 'Lý do', value: reason },
          ],
          confirmLabel: 'Xác nhận đổi HLV',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.rpc('change_class_occurrence', {
        p_org_id: ctx.organizationId,
        p_class_id: String(args.class_id),
        p_date: String(args.date),
        p_schedule_id: isValidUuid(args.schedule_id) ? args.schedule_id : null,
        p_session_id: isValidUuid(args.session_id) ? args.session_id : null,
        p_operation: 'substitute',
        p_replacement: String(args.replacement_coach_id),
        p_reason: String(args.reason),
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không đổi được HLV dạy thay.') };
      return { ok: true, mutated: true, outcome: 'updated', label: `Đổi HLV ca ${args.date}`, summary: `Đã đổi HLV dạy thay cho ca ngày ${args.date}.`, modules: ['schedules', 'attendance'] };
    },
  },
];
