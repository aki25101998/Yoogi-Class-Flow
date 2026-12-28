import { randomBytes } from 'node:crypto';
import { formatVnd, isValidMonth, isValidUuid, safeErrorMessage } from '../helpers';
import { hasPerm, type AssistantTool } from '../tool-registry';

function generateReceiptNumber(dueDate: string): string {
  const clean = dueDate.replace(/-/g, '');
  const suffix = randomBytes(2).readUInt16BE(0).toString(10).padStart(5, '0').slice(-4);
  return `PT-${clean}-${suffix}`;
}

export const tuitionTools: AssistantTool[] = [
  {
    name: 'add_tuition',
    description: 'Tạo một phiếu thu học phí cho học viên (yêu cầu xác nhận; Owner/Admin).',
    parameters: {
      type: 'object',
      properties: {
        student_id: { type: 'string' },
        class_id: { type: 'string' },
        amount: { type: 'number' },
        due_date: { type: 'string', description: 'Kỳ thu YYYY-MM.' },
        notes: { type: 'string' },
      },
      required: ['student_id', 'amount', 'due_date'],
    },
    modules: ['tuition'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
    async preview(ctx, args) {
      const amount = Math.round(Number(args.amount));
      if (!isValidUuid(args.student_id) || !Number.isFinite(amount) || amount <= 0 || !isValidMonth(args.due_date)) {
        return { ok: false, error: 'Cần học viên hợp lệ, số tiền > 0 và kỳ thu YYYY-MM.' };
      }
      const { data: student } = await ctx.supabase.from('students').select('id, name').eq('id', args.student_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!student) return { ok: false, error: 'Không tìm thấy học viên.' };
      let className = 'Không gắn lớp';
      if (isValidUuid(args.class_id)) {
        const { data: cls } = await ctx.supabase.from('venue_classes').select('id, name').eq('id', args.class_id).eq('organization_id', ctx.organizationId).maybeSingle();
        if (!cls) return { ok: false, error: 'Lớp học không thuộc trung tâm.' };
        className = cls.name;
      }
      return {
        ok: true,
        normalizedArgs: {
          student_id: student.id,
          class_id: isValidUuid(args.class_id) ? args.class_id : null,
          amount,
          due_date: args.due_date.trim(),
          notes: typeof args.notes === 'string' ? args.notes.trim() || null : null,
        },
        preview: {
          title: `Tạo phiếu học phí — ${student.name}`,
          summary: `Thu ${formatVnd(amount)} kỳ ${args.due_date}.`,
          fields: [
            { label: 'Học viên', value: student.name },
            { label: 'Lớp', value: className },
            { label: 'Kỳ thu', value: args.due_date },
            { label: 'Số tiền', value: formatVnd(amount) },
            ...(typeof args.notes === 'string' && args.notes.trim() ? [{ label: 'Ghi chú', value: args.notes.trim() }] : []),
          ],
          confirmLabel: 'Tạo phiếu học phí',
        },
      };
    },
    async execute(ctx, args) {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { error } = await ctx.supabase.from('tuition').insert({
          organization_id: ctx.organizationId,
          student_id: String(args.student_id),
          class_id: isValidUuid(args.class_id) ? args.class_id : null,
          amount: Number(args.amount),
          due_date: String(args.due_date),
          status: 'unpaid',
          paid_amount: 0,
          receipt_number: generateReceiptNumber(String(args.due_date)),
          notes: (args.notes as string | null) ?? null,
        });
        if (!error) {
          return {
            ok: true,
            mutated: true,
            outcome: 'created',
            label: 'Tạo phiếu học phí',
            summary: `Đã tạo phiếu học phí ${formatVnd(Number(args.amount))} kỳ ${args.due_date}.`,
            modules: ['tuition'],
          };
        }
        lastError = error;
        if (error.code !== '23505') break;
      }
      return { ok: false, error: safeErrorMessage(lastError, 'Không tạo được phiếu học phí.') };
    },
  },
  {
    name: 'create_batch_tuition',
    description: 'Tạo học phí hàng loạt cho nhiều học viên trong một lớp (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        class_id: { type: 'string' },
        due_date: { type: 'string', description: 'Kỳ thu YYYY-MM.' },
        students: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              student_id: { type: 'string' },
              amount: { type: 'number' },
              notes: { type: 'string' },
            },
            required: ['student_id', 'amount'],
          },
        },
      },
      required: ['class_id', 'due_date', 'students'],
    },
    modules: ['tuition'],
    authorize: ctx => hasPerm(ctx, 'manage_tuition'),
    resolveRisk: () => ({ mode: 'confirm', category: 'bulk' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.class_id) || !isValidMonth(args.due_date)) {
        return { ok: false, error: 'Cần class_id hợp lệ và kỳ thu YYYY-MM.' };
      }
      const rawStudents = Array.isArray(args.students) ? args.students : [];
      const students = rawStudents
        .map(item => {
          const rec = (item ?? {}) as Record<string, unknown>;
          return {
            student_id: String(rec.student_id ?? ''),
            amount: Math.round(Number(rec.amount ?? 0)),
            ...(typeof rec.notes === 'string' && rec.notes.trim() ? { notes: rec.notes.trim() } : {}),
          };
        })
        .filter(s => isValidUuid(s.student_id) && s.amount > 0);
      if (students.length === 0) return { ok: false, error: 'Danh sách học viên tạo học phí không hợp lệ.' };
      const total = students.reduce((sum, s) => sum + s.amount, 0);
      const { data: cls } = await ctx.supabase.from('venue_classes').select('id, name').eq('id', args.class_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!cls) return { ok: false, error: 'Không tìm thấy lớp học.' };
      return {
        ok: true,
        normalizedArgs: { class_id: cls.id, due_date: args.due_date.trim(), students },
        preview: {
          title: `Tạo học phí hàng loạt — ${cls.name}`,
          summary: `${students.length} học viên kỳ ${args.due_date}, tổng ${formatVnd(total)}.`,
          fields: [
            { label: 'Lớp học', value: cls.name },
            { label: 'Kỳ thu', value: args.due_date },
            { label: 'Số học viên', value: String(students.length) },
            { label: 'Tổng cộng', value: formatVnd(total) },
          ],
          confirmLabel: 'Tạo hàng loạt',
        },
      };
    },
    async execute(ctx, args) {
      const { data, error } = await ctx.supabase.rpc('create_batch_tuition', {
        p_organization_id: ctx.organizationId,
        p_class_id: String(args.class_id),
        p_due_date: String(args.due_date),
        p_students: args.students,
      });
      if (error || data?.success === false) {
        return { ok: false, error: data?.error || safeErrorMessage(error, 'Không tạo được học phí hàng loạt.') };
      }
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: 'Tạo học phí hàng loạt',
        summary: `Đã tạo ${data?.inserted_count ?? 0} phiếu học phí (bỏ qua ${data?.skipped_count ?? 0} phiếu trùng).`,
        modules: ['tuition'],
      };
    },
  },
  {
    name: 'record_tuition_payment',
    description: 'Ghi nhận thanh toán học phí (tự động đồng bộ sang Sổ quỹ; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        tuition_id: { type: 'string' },
        amount: { type: 'number' },
        payment_method: { type: 'string', enum: ['cash', 'bank_transfer', 'other'] },
        notes: { type: 'string' },
      },
      required: ['tuition_id', 'amount', 'payment_method'],
    },
    modules: ['tuition', 'finance'],
    authorize: ctx => hasPerm(ctx, 'manage_tuition'),
    resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
    async preview(ctx, args) {
      const amount = Math.round(Number(args.amount));
      if (!isValidUuid(args.tuition_id) || !Number.isFinite(amount) || amount <= 0) {
        return { ok: false, error: 'Cần mã phiếu học phí và số tiền > 0.' };
      }
      const { data: t } = await ctx.supabase
        .from('tuition')
        .select('id, amount, paid_amount, due_date, receipt_number, students(name)')
        .eq('id', args.tuition_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!t) return { ok: false, error: 'Không tìm thấy khoản học phí.' };
      const remaining = Number(t.amount ?? 0) - Number(t.paid_amount ?? 0);
      if (amount > remaining) return { ok: false, error: `Số tiền vượt quá phần còn nợ (${formatVnd(remaining)}).` };
      const student = t.students as unknown as { name?: string } | null;
      const method = ['cash', 'bank_transfer', 'other'].includes(String(args.payment_method)) ? String(args.payment_method) : 'cash';
      const methodLabel = method === 'bank_transfer' ? 'Chuyển khoản' : method === 'cash' ? 'Tiền mặt' : 'Khác';
      const notes = typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim() : null;
      return {
        ok: true,
        normalizedArgs: { tuition_id: t.id, amount, payment_method: method, notes },
        preview: {
          title: `Ghi nhận thu học phí ${t.receipt_number ?? ''}`.trim(),
          summary: `Thu ${formatVnd(amount)} (${methodLabel}) cho ${student?.name ?? 'học viên'} kỳ ${t.due_date}.`,
          fields: [
            { label: 'Học viên', value: student?.name ?? 'Không hiển thị (do RLS)' },
            { label: 'Kỳ thu', value: t.due_date ?? '' },
            { label: 'Số tiền thu', value: formatVnd(amount) },
            { label: 'Còn nợ trước/sau', before: formatVnd(remaining), value: formatVnd(remaining - amount) },
            { label: 'Phương thức', value: methodLabel },
          ],
          warning: notes && !ctx.isAdminOrOwner
            ? 'Ghi chú bổ sung chỉ do Admin/Chủ trung tâm lưu được — hệ thống sẽ vẫn ghi nhận thanh toán và bỏ qua ghi chú.'
            : 'Hệ thống sẽ tự động tạo bút toán thu trong Sổ quỹ.',
          confirmLabel: 'Xác nhận thu tiền',
        },
      };
    },
    async execute(ctx, args) {
      const { data, error } = await ctx.supabase.rpc('record_tuition_payment', {
        p_tuition_id: String(args.tuition_id),
        p_amount: Number(args.amount),
        p_organization_id: ctx.organizationId,
        p_payment_method: String(args.payment_method),
        p_created_by: ctx.profileId,
      });
      if (error || data?.success === false) {
        return { ok: false, error: data?.error || safeErrorMessage(error, 'Không ghi nhận được thanh toán.') };
      }

      let noteWarning = '';
      if (args.notes && ctx.isAdminOrOwner) {
        const { error: noteError } = await ctx.supabase
          .from('tuition')
          .update({ notes: String(args.notes) })
          .eq('id', String(args.tuition_id))
          .eq('organization_id', ctx.organizationId);
        if (noteError) noteWarning = ' (Lưu ý: thanh toán đã ghi nhận nhưng chưa lưu được ghi chú.)';
      }

      return {
        ok: true,
        mutated: true,
        outcome: 'updated',
        label: 'Thu học phí',
        summary: `Đã ghi nhận thu ${formatVnd(Number(args.amount))}.${noteWarning}`,
        modules: ['tuition', 'finance'],
      };
    },
  },
  {
    name: 'delete_tuition',
    description: 'Xóa phiếu học phí chưa có thanh toán (yêu cầu xác nhận; Owner/Admin).',
    parameters: {
      type: 'object',
      properties: { tuition_id: { type: 'string' } },
      required: ['tuition_id'],
    },
    modules: ['tuition'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.tuition_id)) return { ok: false, error: 'Thiếu mã phiếu học phí.' };
      const { data: t } = await ctx.supabase
        .from('tuition')
        .select('id, amount, paid_amount, due_date, receipt_number, students(name)')
        .eq('id', args.tuition_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!t) return { ok: false, error: 'Không tìm thấy khoản học phí.' };
      if (Number(t.paid_amount ?? 0) > 0) return { ok: false, error: 'Không thể xóa khoản học phí đã có thanh toán.' };
      const student = t.students as unknown as { name?: string } | null;
      return {
        ok: true,
        normalizedArgs: { tuition_id: t.id },
        preview: {
          title: `Xóa phiếu học phí ${t.receipt_number ?? ''}`.trim(),
          summary: `Xóa phiếu ${formatVnd(Number(t.amount))} của ${student?.name ?? 'học viên'} kỳ ${t.due_date}.`,
          fields: [
            { label: 'Học viên', value: student?.name ?? 'Học viên' },
            { label: 'Số tiền', value: formatVnd(Number(t.amount)) },
            { label: 'Kỳ thu', value: t.due_date ?? '' },
          ],
          confirmLabel: 'Xác nhận xóa',
        },
      };
    },
    async execute(ctx, args) {
      const { data, error } = await ctx.supabase
        .from('tuition')
        .delete()
        .eq('id', String(args.tuition_id))
        .eq('organization_id', ctx.organizationId)
        .eq('paid_amount', 0)
        .select('id');
      if (error || !data?.length) return { ok: false, error: safeErrorMessage(error, 'Không xóa được phiếu (có thể đã có thanh toán).') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa học phí', summary: 'Đã xóa phiếu học phí.', modules: ['tuition'] };
    },
  },
];
