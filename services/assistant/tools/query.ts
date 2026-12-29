import { getSessionsForDate, getSessionsForDates } from '@/services/session.service';
import { getOrganizationRoles } from '@/services/roles.service';
import {
  formatVnd,
  getTodayBusinessDate,
  isValidMonth,
  isValidUuid,
  normalizeDateString,
  normalizeText,
  safeErrorMessage,
  truncateList,
} from '../helpers';
import { hasPerm, isActiveCoach, type AssistantTool } from '../tool-registry';

function addDays(dateStr: string, offset: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function listDatesBetween(start: string, end: string, maxDays = 14): string[] {
  const out: string[] = [];
  let cursor = start;
  while (cursor <= end && out.length < maxDays) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

export const queryTools: AssistantTool[] = [
  {
    name: 'get_workspace_overview',
    description: 'Xem tổng quan trung tâm đang chọn, vai trò/quyền của người dùng, tháng chuyển đổi kỳ lương và số liệu nhanh.',
    parameters: { type: 'object', properties: {} },
    modules: ['settings'],
    isReadOnly: true,
    authorize: () => true,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx) {
      const org = ctx.organizationContext.organization;
      const summary: Record<string, unknown> = {
        organization_name: org.name,
        subscription_plan: org.subscription_plan,
        subscription_status: org.subscription_status,
        payroll_cutover_month: org.payroll_cutover_month ?? null,
        role: ctx.role,
        permissions: ctx.isAdminOrOwner ? ['ALL'] : ctx.permissions,
        has_active_coach_profile: isActiveCoach(ctx),
        today: getTodayBusinessDate(),
      };
      if (ctx.isAdminOrOwner) {
        const [venues, classes, students, coaches] = await Promise.all([
          ctx.supabase.from('venues').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('status', 'active'),
          ctx.supabase.from('venue_classes').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('status', 'active'),
          ctx.supabase.from('students').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('status', 'active'),
          ctx.supabase.from('coaches').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('status', 'active'),
        ]);
        summary.counts = {
          active_venues: venues.count ?? 0,
          active_classes: classes.count ?? 0,
          active_students: students.count ?? 0,
          active_coaches: coaches.count ?? 0,
        };
      }
      return { ok: true, data: summary };
    },
  },
  {
    name: 'list_venues',
    description: 'Lấy danh sách cơ sở / chi nhánh của trung tâm.',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Từ khóa tìm theo tên hoặc địa chỉ cơ sở.' },
        status: { type: 'string', enum: ['active', 'inactive', 'all'], description: 'Lọc trạng thái (mặc định all).' },
      },
    },
    modules: ['venues'],
    isReadOnly: true,
    authorize: () => true,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      let query = ctx.supabase
        .from('venues')
        .select('id, name, address, status')
        .eq('organization_id', ctx.organizationId)
        .order('name');
      if (args.status === 'active' || args.status === 'inactive') query = query.eq('status', args.status);
      const { data, error } = await query;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được danh sách cơ sở.') };
      const needle = typeof args.search === 'string' ? normalizeText(args.search) : '';
      const filtered = (data ?? []).filter(v => !needle || normalizeText(`${v.name} ${v.address ?? ''}`).includes(needle));
      const result = truncateList(filtered, 50);
      return {
        ok: true,
        data: result,
        entityRefs: result.items.slice(0, 8).map(v => ({ kind: 'venue', id: v.id, label: v.name })),
      };
    },
  },
  {
    name: 'list_classes',
    description: 'Lấy danh sách lớp học (kèm cơ sở, HLV phụ trách và trạng thái). Với HLV chỉ được gán qua lịch định kỳ/ca dạy, hãy dùng get_schedules_and_sessions.',
    parameters: {
      type: 'object',
      properties: {
        venue_id: { type: 'string', description: 'Lọc theo UUID cơ sở.' },
        search: { type: 'string', description: 'Từ khóa tên lớp.' },
        status: { type: 'string', enum: ['active', 'inactive', 'all'] },
      },
    },
    modules: ['classes'],
    isReadOnly: true,
    authorize: () => true,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const canSeeFee = ctx.isAdminOrOwner || hasPerm(ctx, 'manage_tuition') || hasPerm(ctx, 'manage_finance');
      const cols = canSeeFee
        ? 'id, name, venue_id, status, start_time, end_time, default_tuition_fee, venues(id, name), class_coaches(coach_id, role, coaches(id, nickname, organization_members(profiles(name))))'
        : 'id, name, venue_id, status, start_time, end_time, venues(id, name), class_coaches(coach_id, role, coaches(id, nickname, organization_members(profiles(name))))';
      let query = ctx.supabase.from('venue_classes').select(cols).eq('organization_id', ctx.organizationId).order('name');
      if (isValidUuid(args.venue_id)) query = query.eq('venue_id', args.venue_id);
      if (args.status === 'active' || args.status === 'inactive') query = query.eq('status', args.status);
      const { data, error } = await query;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được danh sách lớp học.') };
      const needle = typeof args.search === 'string' ? normalizeText(args.search) : '';
      const mapped = ((data ?? []) as unknown as Array<Record<string, unknown>>)
        .filter(c => !needle || normalizeText(String(c.name ?? '')).includes(needle))
        .map(c => {
          const venue = c.venues as { id?: string; name?: string } | null;
          const coaches = (Array.isArray(c.class_coaches) ? c.class_coaches : []).map((cc: Record<string, unknown>) => {
            const coach = cc.coaches as { nickname?: string; organization_members?: { profiles?: { name?: string } } } | null;
            return {
              coach_id: cc.coach_id,
              role: cc.role,
              name: coach?.nickname || coach?.organization_members?.profiles?.name || 'HLV',
            };
          });
          return {
            id: c.id,
            name: c.name,
            venue_id: c.venue_id,
            venue_name: venue?.name ?? null,
            status: c.status,
            start_time: c.start_time,
            end_time: c.end_time,
            ...(canSeeFee ? { default_tuition_fee: c.default_tuition_fee ?? 0 } : {}),
            coaches,
          };
        });
      const result = truncateList(mapped, 50);
      return {
        ok: true,
        data: {
          ...result,
          ...(!ctx.isAdminOrOwner ? { note: 'HLV chỉ được phân công qua lịch/ca hãy tra cứu thêm bằng get_schedules_and_sessions.' } : {}),
        },
        entityRefs: result.items.slice(0, 8).map(c => ({ kind: 'class', id: String(c.id), label: String(c.name) })),
      };
    },
  },
  {
    name: 'get_schedules_and_sessions',
    description: 'Xem lịch học định kỳ và ca dạy thực tế trong ngày hoặc khoảng ngày (tối đa 14 ngày). Dùng công cụ này để xem lịch của HLV hôm nay hoặc cả tuần.',
    parameters: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Ngày bắt đầu YYYY-MM-DD (mặc định hôm nay).' },
        end_date: { type: 'string', description: 'Ngày kết thúc YYYY-MM-DD (mặc định bằng start_date).' },
        coach_id: { type: 'string', description: 'Chỉ áp dụng cho quản lý lịch/chấm công.' },
        include_recurring_rules: { type: 'boolean', description: 'Bao gồm danh sách quy tắc lịch định kỳ active.' },
      },
    },
    modules: ['schedules'],
    isReadOnly: true,
    authorize: ctx => ctx.isAdminOrOwner || hasPerm(ctx, 'manage_schedule') || hasPerm(ctx, 'manage_attendance') || Boolean(ctx.coachId),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const canViewRoster = ctx.isAdminOrOwner || hasPerm(ctx, 'manage_schedule') || hasPerm(ctx, 'manage_attendance');
      const start = typeof args.start_date === 'string' ? (normalizeDateString(args.start_date) ?? getTodayBusinessDate()) : getTodayBusinessDate();
      const end = typeof args.end_date === 'string' ? (normalizeDateString(args.end_date) ?? start) : start;
      if (end < start) return { ok: false, error: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.' };

      const filterCoach = canViewRoster ? (isValidUuid(args.coach_id) ? args.coach_id : undefined) : (ctx.coachId ?? undefined);
      if (!canViewRoster && !filterCoach) return { ok: true, data: { sessions: [], recurring_schedules: [] } };

      const dates = listDatesBetween(start, end, 14);
      const sessions = dates.length === 1
        ? await getSessionsForDate(ctx.organizationId, dates[0], filterCoach)
        : await getSessionsForDates(ctx.organizationId, dates, filterCoach);

      const compactSessions = sessions.map(s => ({
        session_id: s.isVirtual ? null : (s.sessionId ?? null),
        schedule_id: s.scheduleId ?? null,
        is_virtual: s.isVirtual,
        date: s.date,
        start_time: s.startTime,
        end_time: s.endTime,
        class_id: s.classId,
        class_name: s.className,
        venue_id: s.venueId,
        venue_name: s.venueName,
        status: s.status,
        coaches: (s.coaches ?? []).map(c => ({
          coach_id: c.coachId,
          name: c.coachName,
          assignment_id: c.assignmentId ?? null,
          approval_status: c.approvalStatus ?? null,
          revision: c.revision ?? null,
          status: c.status,
          check_in_time: c.checkInTime ?? null,
          check_out_time: c.checkOutTime ?? null,
        })),
      }));

      let recurring: unknown[] | undefined;
      if (args.include_recurring_rules) {
        let rq = ctx.supabase
          .from('schedules')
          .select('id, class_id, venue_id, coach_id, day_of_week, start_time, end_time, effective_from, effective_until, status, venue_classes(name), venues(name), schedule_coaches(coach_id, role)')
          .eq('organization_id', ctx.organizationId)
          .eq('status', 'active')
          .order('day_of_week')
          .order('start_time');
        if (!canViewRoster && filterCoach) {
          rq = rq.eq('coach_id', filterCoach);
        }
        const { data } = await rq.limit(50);
        recurring = data ?? [];
      }

      return {
        ok: true,
        data: {
          range: { start, end: dates.at(-1) ?? start },
          sessions: truncateList(compactSessions, 40),
          ...(recurring ? { recurring_schedules: recurring } : {}),
        },
      };
    },
  },
  {
    name: 'search_students',
    description: 'Tìm kiếm học viên theo tên, mã, SĐT, cơ sở, lớp, cấp đai hoặc trạng thái.',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string' },
        venue_id: { type: 'string' },
        class_id: { type: 'string' },
        status: { type: 'string', enum: ['active', 'inactive', 'all'] },
      },
    },
    modules: ['students'],
    isReadOnly: true,
    authorize: ctx =>
      ctx.isAdminOrOwner
      || hasPerm(ctx, 'manage_students')
      || hasPerm(ctx, 'manage_attendance')
      || hasPerm(ctx, 'manage_tuition')
      || Boolean(ctx.coachId),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      let classStudentIds: string[] | null = null;
      if (isValidUuid(args.class_id)) {
        const { data: csRows } = await ctx.supabase
          .from('class_students')
          .select('student_id')
          .eq('organization_id', ctx.organizationId)
          .eq('class_id', args.class_id)
          .eq('status', 'active');
        classStudentIds = (csRows ?? []).map(r => r.student_id);
        if (classStudentIds.length === 0) return { ok: true, data: { items: [], total: 0, truncated: false } };
      }

      let query = ctx.supabase
        .from('students')
        .select('id, name, dob, external_id, phone, parent_name, parent_phone, status, venue_id, current_belt_id, venues(name), organization_belts(name), class_students(class_id, status, venue_classes(name))')
        .eq('organization_id', ctx.organizationId)
        .order('name');
      if (isValidUuid(args.venue_id)) query = query.eq('venue_id', args.venue_id);
      if (args.status === 'active' || args.status === 'inactive') query = query.eq('status', args.status);
      if (classStudentIds) query = query.in('id', classStudentIds);
      const { data, error } = await query;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được danh sách học viên.') };

      const needle = typeof args.search === 'string' ? normalizeText(args.search) : '';
      const mapped = ((data ?? []) as unknown as Array<Record<string, unknown>>)
        .filter(s => !needle || normalizeText(`${s.name ?? ''} ${s.external_id ?? ''} ${s.phone ?? ''} ${s.parent_phone ?? ''}`).includes(needle))
        .map(s => {
          const activeClasses = (Array.isArray(s.class_students) ? s.class_students : [])
            .filter((cs: Record<string, unknown>) => cs.status === 'active')
            .map((cs: Record<string, unknown>) => ({
              class_id: cs.class_id,
              class_name: (cs.venue_classes as { name?: string } | null)?.name ?? null,
            }));
          return {
            id: s.id,
            name: s.name,
            dob: s.dob,
            external_id: s.external_id,
            phone: s.phone,
            parent_name: s.parent_name,
            parent_phone: s.parent_phone,
            status: s.status,
            venue_id: s.venue_id,
            venue_name: (s.venues as { name?: string } | null)?.name ?? null,
            belt_id: s.current_belt_id,
            belt_name: (s.organization_belts as { name?: string } | null)?.name ?? null,
            classes: activeClasses,
          };
        });
      const result = truncateList(mapped, 30);
      return {
        ok: true,
        data: result,
        entityRefs: result.items.slice(0, 8).map(s => ({ kind: 'student', id: String(s.id), label: String(s.name) })),
      };
    },
  },
  {
    name: 'list_coaches',
    description: 'Lấy danh sách huấn luyện viên. Trường nhạy cảm (CCCD, ngày sinh, địa chỉ, ghi chú) chỉ trả cho Owner/Admin.',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string' },
        status: { type: 'string', enum: ['active', 'inactive', 'all'] },
      },
    },
    modules: ['coaches'],
    isReadOnly: true,
    authorize: ctx =>
      ctx.isAdminOrOwner
      || hasPerm(ctx, 'manage_coaches')
      || hasPerm(ctx, 'manage_schedule')
      || hasPerm(ctx, 'manage_venues')
      || hasPerm(ctx, 'view_payroll'),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      // Identity chain per CONSTITUTION.md §3.1: coaches -> organization_members -> profiles (no phone on profiles!)
      const cols = ctx.isAdminOrOwner
        ? 'id, nickname, phone, level, membership_number, dob, gender, address, note, cccd, external_id, status, organization_members(id, role, custom_role_title, status, profiles(name, email))'
        : 'id, nickname, phone, level, status, organization_members(id, role, custom_role_title, status, profiles(name, email))';
      let query = ctx.supabase.from('coaches').select(cols).eq('organization_id', ctx.organizationId);
      if (args.status === 'active' || args.status === 'inactive') query = query.eq('status', args.status);
      const { data, error } = await query;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được danh sách HLV.') };

      const needle = typeof args.search === 'string' ? normalizeText(args.search) : '';
      const mapped = ((data ?? []) as unknown as Array<Record<string, unknown>>)
        .map(c => {
          const member = c.organization_members as { id?: string; role?: string; custom_role_title?: string; status?: string; profiles?: { name?: string; email?: string } } | null;
          const fullName = member?.profiles?.name ?? '';
          const displayName = (c.nickname as string | null) || fullName || 'HLV';
          const base = {
            id: c.id,
            display_name: displayName,
            full_name: fullName,
            nickname: c.nickname ?? null,
            email: member?.profiles?.email && !member.profiles.email.endsWith('@yoogi.invalid') ? member.profiles.email : null,
            phone: c.phone ?? null,
            level: c.level ?? null,
            status: c.status,
            role: member?.role ?? null,
            custom_role_title: member?.custom_role_title ?? null,
          };
          return ctx.isAdminOrOwner
            ? {
              ...base,
              member_id: member?.id ?? null,
              external_id: c.external_id ?? null,
              membership_number: c.membership_number ?? null,
              dob: c.dob ?? null,
              gender: c.gender ?? null,
              address: c.address ?? null,
              note: c.note ?? null,
              cccd: c.cccd ?? null,
            }
            : base;
        })
        .filter(c => !needle || normalizeText(`${c.display_name} ${c.full_name} ${c.email ?? ''} ${c.phone ?? ''}`).includes(needle));

      const result = truncateList(mapped, 40);
      return {
        ok: true,
        data: result,
        entityRefs: result.items.slice(0, 8).map(c => ({ kind: 'coach', id: String(c.id), label: String(c.display_name) })),
      };
    },
  },
  {
    name: 'list_belts',
    description: 'Lấy danh sách cấp đai của trung tâm theo thứ tự.',
    parameters: { type: 'object', properties: {} },
    modules: ['belts'],
    isReadOnly: true,
    authorize: () => true,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx) {
      const { data, error } = await ctx.supabase
        .from('organization_belts')
        .select('id, name, display_order, is_active')
        .eq('organization_id', ctx.organizationId)
        .order('display_order', { ascending: true });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được cấp đai.') };
      return { ok: true, data: data ?? [] };
    },
  },
  {
    name: 'get_attendance_summary',
    description: 'Xem trạng thái chấm công HLV (kèm assignment_id & revision để duyệt công) và điểm danh học viên cho ngày hoặc ca học.',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Ngày YYYY-MM-DD (mặc định hôm nay).' },
        session_id: { type: 'string', description: 'UUID ca dạy cụ thể nếu muốn xem điểm danh học viên.' },
      },
    },
    modules: ['attendance'],
    isReadOnly: true,
    authorize: ctx => ctx.isAdminOrOwner || hasPerm(ctx, 'manage_attendance') || Boolean(ctx.coachId),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const date = typeof args.date === 'string' ? (normalizeDateString(args.date) ?? getTodayBusinessDate()) : getTodayBusinessDate();
      // Never select calculated_salary or salary_config_snapshot (revoked in 049).
      let sessionQuery = ctx.supabase
        .from('class_sessions')
        .select('id, class_id, schedule_id, date, start_time, end_time, status, attendance_revision, venue_classes(name), session_coaches(id, coach_id, assignment_role, status, check_in_at, check_out_at, approval_status, request_reason, revision, removed_at, coaches(nickname, organization_members(profiles(name))))')
        .eq('organization_id', ctx.organizationId)
        .eq('date', date);
      if (isValidUuid(args.session_id)) sessionQuery = sessionQuery.eq('id', args.session_id);
      const { data: sessions, error } = await sessionQuery;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được dữ liệu chấm công.') };

      let studentAttendance: unknown[] | undefined;
      if (isValidUuid(args.session_id)) {
        const { data: att } = await ctx.supabase
          .from('student_session_attendance')
          .select('student_id, status, note, marked_at, students(name)')
          .eq('organization_id', ctx.organizationId)
          .eq('session_id', args.session_id);
        studentAttendance = att ?? [];
      }

      return {
        ok: true,
        data: {
          date,
          sessions: (sessions ?? []).slice(0, 30),
          ...(studentAttendance ? { student_attendance: studentAttendance } : {}),
        },
      };
    },
  },
  {
    name: 'list_tuition',
    description: 'Tra cứu các khoản học phí theo kỳ tháng, lớp, học viên hoặc trạng thái.',
    parameters: {
      type: 'object',
      properties: {
        due_date: { type: 'string', description: 'Kỳ thu YYYY-MM.' },
        class_id: { type: 'string' },
        student_id: { type: 'string' },
        status: { type: 'string', enum: ['unpaid', 'partial', 'paid', 'all'] },
      },
    },
    modules: ['tuition'],
    isReadOnly: true,
    authorize: ctx => ctx.isAdminOrOwner || hasPerm(ctx, 'manage_tuition'),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      let query = ctx.supabase
        .from('tuition')
        .select('id, student_id, class_id, amount, paid_amount, due_date, status, payment_method, receipt_number, notes, paid_at, students(name), venue_classes(name)')
        .eq('organization_id', ctx.organizationId)
        .order('due_date', { ascending: false })
        .limit(100);
      if (isValidMonth(args.due_date)) query = query.eq('due_date', args.due_date);
      if (isValidUuid(args.class_id)) query = query.eq('class_id', args.class_id);
      if (isValidUuid(args.student_id)) query = query.eq('student_id', args.student_id);
      if (args.status === 'unpaid' || args.status === 'partial' || args.status === 'paid') query = query.eq('status', args.status);
      const { data, error } = await query;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được dữ liệu học phí.') };
      const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
      const totalAmount = rows.reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
      const totalPaid = rows.reduce((sum, r) => sum + Number(r.paid_amount ?? 0), 0);
      const result = truncateList(rows, 30);
      return {
        ok: true,
        data: {
          ...result,
          totals: {
            total_amount: totalAmount,
            total_amount_vnd: formatVnd(totalAmount),
            total_paid: totalPaid,
            total_paid_vnd: formatVnd(totalPaid),
            remaining: totalAmount - totalPaid,
            remaining_vnd: formatVnd(totalAmount - totalPaid),
          },
          ...(!ctx.isAdminOrOwner ? { note: 'Do RLS, tên học viên ngoài lớp phụ trách có thể hiển thị null.' } : {}),
        },
      };
    },
  },
  {
    name: 'get_finance_summary',
    description: 'Xem tổng hợp Thu/Chi/Lợi nhuận ròng, cơ cấu theo cơ sở, danh sách giao dịch gần đây và cây danh mục thu chi.',
    parameters: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'YYYY-MM-DD (mặc định đầu tháng hiện tại).' },
        end_date: { type: 'string', description: 'YYYY-MM-DD (mặc định hôm nay).' },
        venue_id: { type: 'string' },
        include_categories: { type: 'boolean' },
      },
    },
    modules: ['finance'],
    isReadOnly: true,
    authorize: ctx => ctx.isAdminOrOwner || hasPerm(ctx, 'manage_finance'),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const today = getTodayBusinessDate();
      const start = typeof args.start_date === 'string' ? (normalizeDateString(args.start_date) ?? `${today.slice(0, 7)}-01`) : `${today.slice(0, 7)}-01`;
      const end = typeof args.end_date === 'string' ? (normalizeDateString(args.end_date) ?? today) : today;
      let query = ctx.supabase
        .from('finance_transactions')
        .select('id, type, category, category_id, parent_category, sub_category, amount, date, description, venue_id, payment_method, source_type')
        .eq('organization_id', ctx.organizationId)
        .gte('date', start)
        .lte('date', end)
        .order('date', { ascending: false });
      if (isValidUuid(args.venue_id)) query = query.eq('venue_id', args.venue_id);
      const { data, error } = await query;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được dữ liệu sổ quỹ.') };

      const rows = data ?? [];
      let income = 0;
      let expense = 0;
      for (const tx of rows) {
        const amt = Number(tx.amount ?? 0);
        if (tx.type === 'income') income += amt;
        else if (tx.type === 'expense') expense += amt;
      }

      let categories: unknown[] | undefined;
      if (args.include_categories !== false) {
        const { data: catRows } = await ctx.supabase
          .from('finance_categories')
          .select('id, parent_id, name, type, icon, display_order')
          .eq('organization_id', ctx.organizationId)
          .order('display_order');
        categories = catRows ?? [];
      }

      return {
        ok: true,
        data: {
          range: { start, end },
          totals: {
            income,
            income_vnd: formatVnd(income),
            expense,
            expense_vnd: formatVnd(expense),
            net_profit: income - expense,
            net_profit_vnd: formatVnd(income - expense),
            transaction_count: rows.length,
          },
          recent_transactions: truncateList(rows, 30),
          ...(categories ? { categories } : {}),
        },
      };
    },
  },
  {
    name: 'get_payroll_summary',
    description: 'Xem bảng lương / kỳ lương HLV, quy tắc lương đang dùng hoặc thu nhập cá nhân (đối với HLV).',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Tháng YYYY-MM (tùy chọn).' },
        include_rules: { type: 'boolean' },
      },
    },
    modules: ['payroll'],
    isReadOnly: true,
    authorize: ctx =>
      ctx.isAdminOrOwner
      || hasPerm(ctx, 'view_payroll')
      || hasPerm(ctx, 'manage_payroll')
      || hasPerm(ctx, 'pay_payroll')
      || Boolean(ctx.coachId),
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const canManageOrViewAll = ctx.isAdminOrOwner || hasPerm(ctx, 'view_payroll') || hasPerm(ctx, 'manage_payroll') || hasPerm(ctx, 'pay_payroll');
      if (!canManageOrViewAll) {
        const { data, error } = await ctx.supabase.rpc('read_my_coach_payroll', { p_org_id: ctx.organizationId });
        if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được phiếu lương cá nhân.') };
        return { ok: true, data: { scope: 'self', lines: data ?? [] } };
      }

      let periodQuery = ctx.supabase
        .from('payroll_periods')
        .select('id, month, status, total_amount, coach_count, session_count, approved_at, paid_at')
        .eq('organization_id', ctx.organizationId)
        .order('month', { ascending: false })
        .limit(12);
      if (isValidMonth(args.month)) periodQuery = periodQuery.eq('month', args.month);
      const { data: periods, error } = await periodQuery;
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được kỳ lương.') };

      let lines: unknown[] = [];
      let disbursements: unknown[] = [];
      if (isValidMonth(args.month) && periods?.[0]?.id) {
        const [lineRes, disbRes] = await Promise.all([
          ctx.supabase.from('coach_payroll_lines')
            .select('id, coach_id, kind, label, amount')
            .eq('organization_id', ctx.organizationId)
            .eq('period_id', periods[0].id)
            .limit(100),
          ctx.supabase.from('coach_payroll_disbursements')
            .select('coach_id, payment_id, amount, created_at')
            .eq('organization_id', ctx.organizationId)
            .eq('period_id', periods[0].id),
        ]);
        lines = lineRes.data ?? [];
        disbursements = disbRes.data ?? [];
      }

      let rules: unknown[] | undefined;
      if (args.include_rules && (ctx.isAdminOrOwner || hasPerm(ctx, 'view_payroll'))) {
        const { data: ruleRows } = await ctx.supabase
          .from('salary_rules')
          .select('id, name, calculation_type, scope_type, scope_venue_id, scope_class_id, scope_coach_id, amount, percentage, priority, merge_mode, status, effective_from, effective_to')
          .eq('organization_id', ctx.organizationId)
          .neq('status', 'archived')
          .order('priority', { ascending: false })
          .limit(50);
        rules = ruleRows ?? [];
      }

      return {
        ok: true,
        data: {
          payroll_cutover_month: ctx.organizationContext.organization.payroll_cutover_month ?? null,
          periods: periods ?? [],
          ...(lines.length ? { lines: truncateList(lines, 40) } : {}),
          ...(disbursements.length ? { disbursements } : {}),
          ...(rules ? { salary_rules: rules } : {}),
        },
      };
    },
  },
  {
    name: 'list_members_and_roles',
    description: 'Lấy danh sách thành viên, lời mời đang chờ và các định nghĩa vai trò/quyền trong trung tâm.',
    parameters: { type: 'object', properties: {} },
    modules: ['members', 'roles'],
    isReadOnly: true,
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx) {
      const [membersRes, invitesRes, roles] = await Promise.all([
        ctx.supabase
          .from('organization_members')
          .select('id, user_id, role, custom_role_title, status, permissions, profiles(name, email)')
          .eq('organization_id', ctx.organizationId)
          .neq('status', 'removed'),
        ctx.supabase
          .from('organization_invitations')
          .select('id, email, role, custom_role_title, status, expires_at')
          .eq('organization_id', ctx.organizationId)
          .eq('status', 'pending'),
        getOrganizationRoles(ctx.organizationId),
      ]);
      if (membersRes.error) return { ok: false, error: safeErrorMessage(membersRes.error, 'Không tải được danh sách thành viên.') };
      return {
        ok: true,
        data: {
          members: truncateList(membersRes.data ?? [], 50),
          pending_invitations: invitesRes.data ?? [],
          roles,
        },
      };
    },
  },
  {
    name: 'list_version_history',
    description: 'Xem 20 phiên bản lịch sử thay đổi gần nhất của trung tâm (chỉ đọc; khôi phục thực hiện tại /settings/version-history).',
    parameters: { type: 'object', properties: {} },
    modules: ['settings'],
    isReadOnly: true,
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx) {
      const { data, error } = await ctx.supabase
        .from('version_history')
        .select('id, version_number, summary, action_type, created_at, profiles:created_by(name)')
        .eq('organization_id', ctx.organizationId)
        .order('version_number', { ascending: false })
        .limit(20);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không tải được lịch sử phiên bản.') };
      return { ok: true, data: data ?? [] };
    },
  },
];
