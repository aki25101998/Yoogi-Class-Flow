import {
  formatTitleCase,
  isValidUuid,
  normalizeBirthDate,
  normalizeEmail,
  normalizePhone,
  normalizeText,
  safeErrorMessage,
} from '../helpers';
import type { AssistantTool } from '../tool-registry';

function normalizeGender(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const map: Record<string, string> = { nam: 'Nam', male: 'Nam', nu: 'Nữ', female: 'Nữ', khac: 'Khác', other: 'Khác' };
  return map[normalizeText(value)] ?? null;
}

export const studentTools: AssistantTool[] = [
  {
    name: 'create_student',
    description: 'Thêm học viên mới (kiểm tra trùng tên+ngày sinh hoặc mã học viên; lớp xếp phải active và thuộc đúng cơ sở).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        dob: { type: 'string', description: 'DD/MM/YYYY hoặc YYYY-MM-DD' },
        venue_id: { type: 'string' },
        class_id: { type: 'string' },
        current_belt_id: { type: 'string' },
        phone: { type: 'string' },
        parent_name: { type: 'string' },
        parent_phone: { type: 'string' },
        email: { type: 'string' },
        gender: { type: 'string' },
        address: { type: 'string' },
        note: { type: 'string' },
        external_id: { type: 'string' },
      },
      required: ['name', 'dob', 'venue_id'],
    },
    modules: ['students'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      const name = typeof args.name === 'string' ? formatTitleCase(args.name) : '';
      const dob = typeof args.dob === 'string' ? normalizeBirthDate(args.dob) : null;
      if (!name || !dob || !isValidUuid(args.venue_id)) {
        return { ok: false, error: 'Cần họ tên, ngày sinh hợp lệ và cơ sở.' };
      }

      const { data: venue } = await ctx.supabase.from('venues').select('id, name').eq('id', args.venue_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!venue) return { ok: false, error: 'Cơ sở không tồn tại trong trung tâm.' };

      let classId: string | null = null;
      let className: string | null = null;
      if (isValidUuid(args.class_id)) {
        const { data: cls } = await ctx.supabase
          .from('venue_classes')
          .select('id, name, venue_id, status')
          .eq('id', args.class_id)
          .eq('organization_id', ctx.organizationId)
          .maybeSingle();
        if (!cls) return { ok: false, error: 'Lớp học không tồn tại trong trung tâm.' };
        if (cls.venue_id !== venue.id) return { ok: false, error: 'Lớp học không thuộc cơ sở đã chọn.' };
        if (cls.status !== 'active') return { ok: false, error: 'Lớp học hiện đang tạm ngưng.' };
        classId = cls.id;
        className = cls.name;
      }

      if (isValidUuid(args.current_belt_id)) {
        const { data: belt } = await ctx.supabase.from('organization_belts').select('id').eq('id', args.current_belt_id).eq('organization_id', ctx.organizationId).maybeSingle();
        if (!belt) return { ok: false, error: 'Cấp đai không tồn tại trong trung tâm.' };
      }

      const externalId = typeof args.external_id === 'string' && args.external_id.trim() ? args.external_id.trim() : null;
      const { data: duplicates } = await ctx.supabase
        .from('students')
        .select('id, name, dob, external_id')
        .eq('organization_id', ctx.organizationId);
      const dup = (duplicates ?? []).find(s =>
        (externalId && s.external_id && s.external_id.toLowerCase() === externalId.toLowerCase())
        || (normalizeText(s.name) === normalizeText(name) && s.dob === dob));
      if (dup) {
        return {
          ok: true,
          mutated: false,
          data: { already_exists: true, student: dup },
          entityRefs: [{ kind: 'student', id: dup.id, label: dup.name }],
        };
      }

      const phone = typeof args.phone === 'string' && args.phone.trim() ? normalizePhone(args.phone) : null;
      const parentPhone = typeof args.parent_phone === 'string' && args.parent_phone.trim() ? normalizePhone(args.parent_phone) : null;
      const email = typeof args.email === 'string' && args.email.trim() ? normalizeEmail(args.email) : null;
      if (typeof args.phone === 'string' && args.phone.trim() && !phone) return { ok: false, error: 'Số điện thoại học viên không hợp lệ.' };
      if (typeof args.parent_phone === 'string' && args.parent_phone.trim() && !parentPhone) return { ok: false, error: 'Số điện thoại phụ huynh không hợp lệ.' };
      if (typeof args.email === 'string' && args.email.trim() && !email) return { ok: false, error: 'Email không hợp lệ.' };

      const { data: created, error } = await ctx.supabase
        .from('students')
        .insert({
          organization_id: ctx.organizationId,
          name,
          dob,
          venue_id: venue.id,
          current_belt_id: isValidUuid(args.current_belt_id) ? args.current_belt_id : null,
          phone,
          parent_name: typeof args.parent_name === 'string' && args.parent_name.trim() ? formatTitleCase(args.parent_name) : null,
          parent_phone: parentPhone,
          email,
          gender: normalizeGender(args.gender),
          address: typeof args.address === 'string' ? args.address.trim() || null : null,
          note: typeof args.note === 'string' ? args.note.trim() || null : null,
          external_id: externalId,
          status: 'active',
        })
        .select('id, name')
        .single();
      if (error || !created) return { ok: false, error: safeErrorMessage(error, 'Không thêm được học viên.') };

      if (classId) {
        const { error: enrollError } = await ctx.supabase.from('class_students').insert({
          organization_id: ctx.organizationId,
          student_id: created.id,
          class_id: classId,
          status: 'active',
        });
        if (enrollError) {
          return {
            ok: true,
            mutated: true,
            outcome: 'created',
            label: created.name,
            summary: `Đã thêm học viên "${created.name}" nhưng chưa xếp được vào lớp: ${safeErrorMessage(enrollError)}.`,
            modules: ['students'],
            entityRefs: [{ kind: 'student', id: created.id, label: created.name }],
          };
        }
      }

      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: created.name,
        summary: className ? `Đã thêm "${created.name}" vào lớp ${className} · ${venue.name}.` : `Đã thêm học viên "${created.name}" tại ${venue.name}.`,
        modules: ['students'],
        data: { student: created },
        entityRefs: [{ kind: 'student', id: created.id, label: created.name }],
      };
    },
  },
  {
    name: 'update_student',
    description: 'Cập nhật hồ sơ học viên, cấp đai, cơ sở, trạng thái hoặc chuyển lớp.',
    parameters: {
      type: 'object',
      properties: {
        student_id: { type: 'string' },
        name: { type: 'string' },
        dob: { type: 'string' },
        venue_id: { type: 'string' },
        class_id: { type: 'string', description: 'Chuyển sang lớp học active mới.' },
        current_belt_id: { type: 'string' },
        phone: { type: 'string' },
        parent_name: { type: 'string' },
        parent_phone: { type: 'string' },
        email: { type: 'string' },
        gender: { type: 'string' },
        address: { type: 'string' },
        note: { type: 'string' },
        status: { type: 'string', enum: ['active', 'inactive'] },
      },
      required: ['student_id'],
    },
    modules: ['students'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.student_id)) return { ok: false, error: 'Thiếu mã học viên hợp lệ.' };
      const { data: current } = await ctx.supabase
        .from('students')
        .select('id, name, venue_id')
        .eq('id', args.student_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!current) return { ok: false, error: 'Không tìm thấy học viên.' };

      const targetVenueId = isValidUuid(args.venue_id) ? args.venue_id : current.venue_id;
      const update: Record<string, unknown> = {};
      if (typeof args.name === 'string' && args.name.trim()) update.name = formatTitleCase(args.name);
      if (typeof args.dob === 'string' && args.dob.trim()) {
        const dob = normalizeBirthDate(args.dob);
        if (!dob) return { ok: false, error: 'Ngày sinh không hợp lệ.' };
        update.dob = dob;
      }
      if (isValidUuid(args.venue_id)) {
        const { data: v } = await ctx.supabase.from('venues').select('id').eq('id', args.venue_id).eq('organization_id', ctx.organizationId).maybeSingle();
        if (!v) return { ok: false, error: 'Cơ sở không thuộc trung tâm.' };
        update.venue_id = v.id;
      }
      if (isValidUuid(args.current_belt_id)) {
        const { data: b } = await ctx.supabase.from('organization_belts').select('id').eq('id', args.current_belt_id).eq('organization_id', ctx.organizationId).maybeSingle();
        if (!b) return { ok: false, error: 'Cấp đai không thuộc trung tâm.' };
        update.current_belt_id = b.id;
      }
      if (typeof args.phone === 'string' && args.phone.trim()) {
        const p = normalizePhone(args.phone);
        if (!p) return { ok: false, error: 'SĐT học viên không hợp lệ.' };
        update.phone = p;
      }
      if (typeof args.parent_phone === 'string' && args.parent_phone.trim()) {
        const p = normalizePhone(args.parent_phone);
        if (!p) return { ok: false, error: 'SĐT phụ huynh không hợp lệ.' };
        update.parent_phone = p;
      }
      if (typeof args.parent_name === 'string') update.parent_name = args.parent_name.trim() ? formatTitleCase(args.parent_name) : null;
      if (typeof args.email === 'string' && args.email.trim()) {
        const e = normalizeEmail(args.email);
        if (!e) return { ok: false, error: 'Email không hợp lệ.' };
        update.email = e;
      }
      if (typeof args.gender === 'string') update.gender = normalizeGender(args.gender);
      if (typeof args.address === 'string') update.address = args.address.trim() || null;
      if (typeof args.note === 'string') update.note = args.note.trim() || null;
      if (args.status === 'active' || args.status === 'inactive') update.status = args.status;

      if (isValidUuid(args.class_id)) {
        const { data: cls } = await ctx.supabase
          .from('venue_classes')
          .select('id, venue_id, status')
          .eq('id', args.class_id)
          .eq('organization_id', ctx.organizationId)
          .maybeSingle();
        if (!cls) return { ok: false, error: 'Lớp học không thuộc trung tâm.' };
        if (targetVenueId && cls.venue_id !== targetVenueId) return { ok: false, error: 'Lớp học không thuộc cơ sở của học viên.' };
        if (cls.status !== 'active') return { ok: false, error: 'Lớp học đang tạm ngưng.' };
      }

      if (Object.keys(update).length > 0) {
        const { error } = await ctx.supabase.from('students').update(update).eq('id', current.id).eq('organization_id', ctx.organizationId);
        if (error) return { ok: false, error: safeErrorMessage(error, 'Không cập nhật được học viên.') };
      }

      if (isValidUuid(args.class_id)) {
        await ctx.supabase.from('class_students').update({ status: 'dropped' }).eq('organization_id', ctx.organizationId).eq('student_id', current.id).eq('status', 'active');
        const { data: existing } = await ctx.supabase.from('class_students').select('id').eq('organization_id', ctx.organizationId).eq('student_id', current.id).eq('class_id', args.class_id).maybeSingle();
        if (existing) {
          await ctx.supabase.from('class_students').update({ status: 'active' }).eq('id', existing.id).eq('organization_id', ctx.organizationId);
        } else {
          await ctx.supabase.from('class_students').insert({ organization_id: ctx.organizationId, student_id: current.id, class_id: args.class_id, status: 'active' });
        }
      }

      const finalName = String(update.name ?? current.name);
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: finalName,
        summary: `Đã cập nhật hồ sơ học viên "${finalName}".`,
        modules: ['students'],
        entityRefs: [{ kind: 'student', id: current.id, label: finalName }],
      };
    },
  },
  {
    name: 'enroll_student',
    description: 'Ghi danh học viên đang active vào một lớp học active.',
    parameters: {
      type: 'object',
      properties: { student_id: { type: 'string' }, class_id: { type: 'string' } },
      required: ['student_id', 'class_id'],
    },
    modules: ['students', 'classes'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.student_id) || !isValidUuid(args.class_id)) return { ok: false, error: 'Thiếu mã học viên hoặc mã lớp.' };
      const [sRes, cRes] = await Promise.all([
        ctx.supabase.from('students').select('id, name, status, venue_id').eq('id', args.student_id).eq('organization_id', ctx.organizationId).maybeSingle(),
        ctx.supabase.from('venue_classes').select('id, name, status, venue_id').eq('id', args.class_id).eq('organization_id', ctx.organizationId).maybeSingle(),
      ]);
      if (!sRes.data || sRes.data.status !== 'active') return { ok: false, error: 'Học viên không tồn tại hoặc đã ngừng học.' };
      if (!cRes.data || cRes.data.status !== 'active') return { ok: false, error: 'Lớp học không tồn tại hoặc đang tạm ngưng.' };
      if (sRes.data.venue_id && sRes.data.venue_id !== cRes.data.venue_id) {
        return { ok: false, error: 'Lớp học không thuộc cơ sở của học viên.' };
      }

      const { data: existing } = await ctx.supabase
        .from('class_students')
        .select('id')
        .eq('organization_id', ctx.organizationId)
        .eq('student_id', sRes.data.id)
        .eq('class_id', cRes.data.id)
        .maybeSingle();
      const { error } = existing
        ? await ctx.supabase.from('class_students').update({ status: 'active' }).eq('id', existing.id).eq('organization_id', ctx.organizationId)
        : await ctx.supabase.from('class_students').insert({ organization_id: ctx.organizationId, student_id: sRes.data.id, class_id: cRes.data.id, status: 'active' });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không ghi danh được học viên.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: sRes.data.name,
        summary: `Đã ghi danh "${sRes.data.name}" vào lớp "${cRes.data.name}".`,
        modules: ['students', 'classes'],
      };
    },
  },
  {
    name: 'unenroll_student',
    description: 'Rút học viên khỏi lớp (giữ lịch sử, chuyển trạng thái dropped).',
    parameters: {
      type: 'object',
      properties: { student_id: { type: 'string' }, class_id: { type: 'string' } },
      required: ['student_id', 'class_id'],
    },
    modules: ['students', 'classes'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'auto' }),
    async execute(ctx, args) {
      if (!isValidUuid(args.student_id) || !isValidUuid(args.class_id)) return { ok: false, error: 'Thiếu mã học viên hoặc mã lớp.' };
      const { error } = await ctx.supabase
        .from('class_students')
        .update({ status: 'dropped' })
        .eq('organization_id', ctx.organizationId)
        .eq('student_id', args.student_id)
        .eq('class_id', args.class_id);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không rút được học viên khỏi lớp.') };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Rút khỏi lớp', summary: 'Đã rút học viên khỏi lớp.', modules: ['students', 'classes'] };
    },
  },
  {
    name: 'delete_student',
    description: 'Xóa vĩnh viễn hồ sơ học viên cùng dữ liệu điểm danh/học phí liên quan (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { student_id: { type: 'string' } },
      required: ['student_id'],
    },
    modules: ['students', 'tuition'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.student_id)) return { ok: false, error: 'Thiếu mã học viên hợp lệ.' };
      const { data: student } = await ctx.supabase
        .from('students')
        .select('id, name, dob, class_students(status, venue_classes(name))')
        .eq('id', args.student_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!student) return { ok: false, error: 'Không tìm thấy học viên.' };
      const [{ count: tuitionCount }, { count: attCount }] = await Promise.all([
        ctx.supabase.from('tuition').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('student_id', student.id),
        ctx.supabase.from('student_session_attendance').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('student_id', student.id),
      ]);
      const classes = (Array.isArray(student.class_students) ? student.class_students : [])
        .filter((cs: Record<string, unknown>) => cs.status === 'active')
        .map((cs: Record<string, unknown>) => (cs.venue_classes as { name?: string } | null)?.name)
        .filter(Boolean)
        .join(', ');
      return {
        ok: true,
        normalizedArgs: { student_id: student.id },
        preview: {
          title: `Xóa vĩnh viễn học viên "${student.name}"`,
          summary: `Xóa hồ sơ "${student.name}" (sinh ${student.dob}).`,
          fields: [
            { label: 'Học viên', value: student.name },
            { label: 'Lớp đang học', value: classes || 'Chưa xếp lớp' },
            { label: 'Phiếu học phí bị xóa theo', value: String(tuitionCount ?? 0) },
            { label: 'Bản ghi điểm danh bị xóa theo', value: String(attCount ?? 0) },
          ],
          warning: 'Thao tác không thể hoàn tác.',
          confirmLabel: 'Xóa vĩnh viễn',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase
        .from('students')
        .delete()
        .eq('id', String(args.student_id))
        .eq('organization_id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không xóa được học viên.') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa học viên', summary: 'Đã xóa hồ sơ học viên.', modules: ['students', 'tuition'] };
    },
  },
];
