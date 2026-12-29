import { formatTitleCase, formatVnd, getTodayBusinessDate, isValidUuid, normalizeDateString, safeErrorMessage } from '../helpers';
import type { AssistantTool } from '../tool-registry';

export const financeTools: AssistantTool[] = [
  {
    name: 'add_finance_transaction',
    description: 'Tạo phiếu thu/chi thủ công (MANUAL) trong Sổ quỹ (yêu cầu xác nhận; Owner/Admin).',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['income', 'expense'] },
        amount: { type: 'number' },
        date: { type: 'string', description: 'YYYY-MM-DD (mặc định hôm nay).' },
        category_id: { type: 'string', description: 'UUID danh mục thu/chi.' },
        category: { type: 'string', description: 'Tên danh mục dự phòng nếu chưa chọn category_id.' },
        venue_id: { type: 'string' },
        payment_method: { type: 'string', enum: ['cash', 'bank_transfer', 'other'] },
        description: { type: 'string' },
      },
      required: ['type', 'amount'],
    },
    modules: ['finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
    async preview(ctx, args) {
      const type = args.type === 'income' ? 'income' : args.type === 'expense' ? 'expense' : null;
      const amount = Math.round(Number(args.amount));
      const date = typeof args.date === 'string' ? normalizeDateString(args.date) : getTodayBusinessDate();
      if (!type || !Number.isFinite(amount) || amount <= 0 || !date) {
        return { ok: false, error: 'Loại giao dịch, số tiền > 0 hoặc ngày không hợp lệ.' };
      }

      let categoryId: string | null = null;
      let parentCategory: string | null = null;
      let subCategory: string | null = typeof args.category === 'string' && args.category.trim() ? args.category.trim() : null;
      if (isValidUuid(args.category_id)) {
        const { data: cat } = await ctx.supabase
          .from('finance_categories')
          .select('id, name, type, parent_id')
          .eq('id', args.category_id)
          .eq('organization_id', ctx.organizationId)
          .maybeSingle();
        if (!cat) return { ok: false, error: 'Danh mục không thuộc trung tâm.' };
        if (cat.type !== type) return { ok: false, error: 'Danh mục không khớp loại thu/chi.' };
        categoryId = cat.id;
        if (cat.parent_id) {
          subCategory = cat.name;
          const { data: parent } = await ctx.supabase.from('finance_categories').select('name').eq('id', cat.parent_id).eq('organization_id', ctx.organizationId).maybeSingle();
          parentCategory = parent?.name ?? null;
        } else {
          parentCategory = cat.name;
          subCategory = cat.name;
        }
      }
      if (!categoryId && !subCategory) return { ok: false, error: 'Cần chọn danh mục thu/chi.' };

      let venueName = 'Chung toàn trung tâm';
      let venueId: string | null = null;
      if (isValidUuid(args.venue_id)) {
        const { data: v } = await ctx.supabase.from('venues').select('id, name').eq('id', args.venue_id).eq('organization_id', ctx.organizationId).maybeSingle();
        if (!v) return { ok: false, error: 'Cơ sở không thuộc trung tâm.' };
        venueId = v.id;
        venueName = v.name;
      }

      const method = ['cash', 'bank_transfer', 'other'].includes(String(args.payment_method)) ? String(args.payment_method) : 'cash';
      const description = typeof args.description === 'string' ? args.description.trim() || null : null;
      return {
        ok: true,
        normalizedArgs: {
          type, amount, date, category_id: categoryId, parent_category: parentCategory, sub_category: subCategory,
          category: subCategory || parentCategory || 'Khác', venue_id: venueId, payment_method: method, description,
        },
        preview: {
          title: `Ghi phiếu ${type === 'income' ? 'thu' : 'chi'} — ${formatVnd(amount)}`,
          summary: `${type === 'income' ? 'Thu' : 'Chi'} ${formatVnd(amount)} (${subCategory || parentCategory}) ngày ${date}.`,
          fields: [
            { label: 'Loại', value: type === 'income' ? 'Khoản thu' : 'Khoản chi' },
            { label: 'Số tiền', value: formatVnd(amount) },
            { label: 'Danh mục', value: parentCategory && subCategory && parentCategory !== subCategory ? `${parentCategory} / ${subCategory}` : (subCategory || parentCategory || 'Khác') },
            { label: 'Cơ sở', value: venueName },
            { label: 'Phương thức', value: method === 'bank_transfer' ? 'Chuyển khoản' : method === 'cash' ? 'Tiền mặt' : 'Khác' },
            { label: 'Ngày', value: date },
            ...(description ? [{ label: 'Diễn giải', value: description }] : []),
          ],
          confirmLabel: 'Lưu giao dịch',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.from('finance_transactions').insert({
        organization_id: ctx.organizationId,
        type: String(args.type),
        category: String(args.category),
        category_id: (args.category_id as string | null) ?? null,
        parent_category: (args.parent_category as string | null) ?? null,
        sub_category: (args.sub_category as string | null) ?? null,
        amount: Number(args.amount),
        date: String(args.date),
        description: (args.description as string | null) ?? null,
        venue_id: (args.venue_id as string | null) ?? null,
        payment_method: String(args.payment_method ?? 'cash'),
        source_type: 'MANUAL',
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không lưu được giao dịch sổ quỹ.') };
      return {
        ok: true,
        mutated: true,
        outcome: 'created',
        label: 'Giao dịch sổ quỹ',
        summary: `Đã ghi ${args.type === 'income' ? 'thu' : 'chi'} ${formatVnd(Number(args.amount))} ngày ${args.date}.`,
        modules: ['finance'],
      };
    },
  },
  {
    name: 'delete_finance_transaction',
    description: 'Xóa giao dịch sổ quỹ thủ công (tự chặn giao dịch học phí/lương tự động; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { transaction_id: { type: 'string' } },
      required: ['transaction_id'],
    },
    modules: ['finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.transaction_id)) return { ok: false, error: 'Thiếu mã giao dịch.' };
      const { data: tx } = await ctx.supabase
        .from('finance_transactions')
        .select('id, type, amount, date, category, description, source_type')
        .eq('id', args.transaction_id)
        .eq('organization_id', ctx.organizationId)
        .maybeSingle();
      if (!tx) return { ok: false, error: 'Không tìm thấy giao dịch.' };
      if (tx.source_type && tx.source_type !== 'MANUAL') {
        return { ok: false, error: 'Không thể xóa giao dịch tự động từ Học phí hoặc Lương.' };
      }
      return {
        ok: true,
        normalizedArgs: { transaction_id: tx.id },
        preview: {
          title: 'Xóa giao dịch sổ quỹ',
          summary: `Xóa phiếu ${tx.type === 'income' ? 'thu' : 'chi'} ${formatVnd(Number(tx.amount))} ngày ${tx.date}.`,
          fields: [
            { label: 'Danh mục', value: tx.category ?? '' },
            { label: 'Số tiền', value: formatVnd(Number(tx.amount)) },
            { label: 'Ngày', value: tx.date ?? '' },
            ...(tx.description ? [{ label: 'Diễn giải', value: tx.description }] : []),
          ],
          confirmLabel: 'Xác nhận xóa',
        },
      };
    },
    async execute(ctx, args) {
      // Enforce MANUAL guard directly in DELETE to avoid TOCTOU races.
      const { data, error } = await ctx.supabase
        .from('finance_transactions')
        .delete()
        .eq('id', String(args.transaction_id))
        .eq('organization_id', ctx.organizationId)
        .eq('source_type', 'MANUAL')
        .select('id');
      if (error || !data?.length) return { ok: false, error: safeErrorMessage(error, 'Không xóa được giao dịch (chỉ xóa giao dịch thủ công).') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa giao dịch', summary: 'Đã xóa giao dịch thủ công.', modules: ['finance'] };
    },
  },
  {
    name: 'add_finance_category',
    description: 'Thêm nhóm cha hoặc hạng mục con vào cây danh mục thu chi 2 cấp (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string', enum: ['income', 'expense'] },
        parent_id: { type: 'string' },
        icon: { type: 'string' },
      },
      required: ['name', 'type'],
    },
    modules: ['finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
    async preview(ctx, args) {
      const name = typeof args.name === 'string' ? formatTitleCase(args.name) : '';
      const type = args.type === 'income' ? 'income' : args.type === 'expense' ? 'expense' : null;
      if (!name || !type) return { ok: false, error: 'Thiếu tên hoặc loại danh mục.' };
      let parentName = 'Nhóm cha mới';
      let parentId: string | null = null;
      if (isValidUuid(args.parent_id)) {
        const { data: parent } = await ctx.supabase
          .from('finance_categories')
          .select('id, name, type, parent_id')
          .eq('id', args.parent_id)
          .eq('organization_id', ctx.organizationId)
          .maybeSingle();
        if (!parent || parent.parent_id !== null || parent.type !== type) {
          return { ok: false, error: 'Nhóm cha phải cùng trung tâm, cùng loại thu/chi và là cấp 1.' };
        }
        parentId = parent.id;
        parentName = parent.name;
      }
      return {
        ok: true,
        normalizedArgs: { name, type, parent_id: parentId, icon: typeof args.icon === 'string' && args.icon.trim() ? args.icon.trim() : (parentId ? 'category' : 'folder') },
        preview: {
          title: `Thêm danh mục "${name}"`,
          summary: `Thêm mục ${type === 'income' ? 'thu' : 'chi'} "${name}" (${parentName}).`,
          fields: [
            { label: 'Tên', value: name },
            { label: 'Loại', value: type === 'income' ? 'Khoản thu' : 'Khoản chi' },
            { label: 'Thuộc nhóm', value: parentName },
          ],
          confirmLabel: 'Thêm danh mục',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.from('finance_categories').insert({
        organization_id: ctx.organizationId,
        parent_id: (args.parent_id as string | null) ?? null,
        name: String(args.name),
        type: String(args.type),
        icon: String(args.icon ?? 'category'),
        is_system: false,
        display_order: 99,
      });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không thêm được danh mục.') };
      return { ok: true, mutated: true, outcome: 'created', label: String(args.name), summary: `Đã thêm danh mục "${args.name}".`, modules: ['finance'] };
    },
  },
  {
    name: 'update_finance_category',
    description: 'Cập nhật tên, icon hoặc chuyển nhóm cha cho danh mục thu chi (yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: {
        category_id: { type: 'string' },
        name: { type: 'string' },
        icon: { type: 'string' },
        parent_id: { type: 'string' },
      },
      required: ['category_id', 'name'],
    },
    modules: ['finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.category_id) || typeof args.name !== 'string' || !args.name.trim()) {
        return { ok: false, error: 'Thiếu mã hoặc tên danh mục.' };
      }
      const { data: cat } = await ctx.supabase.from('finance_categories').select('id, name, type, parent_id').eq('id', args.category_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!cat) return { ok: false, error: 'Không tìm thấy danh mục.' };
      let parentId = cat.parent_id;
      if (args.parent_id !== undefined) {
        if (!args.parent_id) {
          parentId = null;
        } else if (isValidUuid(args.parent_id)) {
          if (args.parent_id === cat.id) return { ok: false, error: 'Danh mục không thể tự làm nhóm cha của chính mình.' };
          const [{ count: childCount }, { data: parent }] = await Promise.all([
            ctx.supabase.from('finance_categories').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('parent_id', cat.id),
            ctx.supabase.from('finance_categories').select('id, type, parent_id').eq('id', args.parent_id).eq('organization_id', ctx.organizationId).maybeSingle(),
          ]);
          if ((childCount ?? 0) > 0) return { ok: false, error: 'Nhóm cha đang có mục con, không thể chuyển thành mục con.' };
          if (!parent || parent.parent_id !== null || parent.type !== cat.type) {
            return { ok: false, error: 'Nhóm cha mới không hợp lệ (khác loại hoặc khác tổ chức).' };
          }
          parentId = parent.id;
        }
      }
      const nextName = formatTitleCase(args.name);
      return {
        ok: true,
        normalizedArgs: {
          category_id: cat.id,
          name: nextName,
          ...(typeof args.icon === 'string' && args.icon.trim() ? { icon: args.icon.trim() } : {}),
          parent_id: parentId,
        },
        preview: {
          title: `Sửa danh mục "${cat.name}"`,
          summary: `Cập nhật "${cat.name}" → "${nextName}".`,
          fields: [{ label: 'Tên', before: cat.name, value: nextName }],
          confirmLabel: 'Lưu thay đổi',
        },
      };
    },
    async execute(ctx, args) {
      const update: Record<string, unknown> = { name: String(args.name), parent_id: (args.parent_id as string | null) ?? null, updated_at: new Date().toISOString() };
      if (typeof args.icon === 'string') update.icon = args.icon;
      const { error } = await ctx.supabase.from('finance_categories').update(update).eq('id', String(args.category_id)).eq('organization_id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không cập nhật được danh mục.') };
      return { ok: true, mutated: true, outcome: 'updated', label: String(args.name), summary: `Đã cập nhật danh mục "${args.name}".`, modules: ['finance'] };
    },
  },
  {
    name: 'delete_finance_category',
    description: 'Xóa danh mục thu chi (cảnh báo số mục con bị xóa theo cascade và giao dịch liên quan; yêu cầu xác nhận).',
    parameters: {
      type: 'object',
      properties: { category_id: { type: 'string' } },
      required: ['category_id'],
    },
    modules: ['finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
    async preview(ctx, args) {
      if (!isValidUuid(args.category_id)) return { ok: false, error: 'Thiếu mã danh mục.' };
      const { data: cat } = await ctx.supabase.from('finance_categories').select('id, name').eq('id', args.category_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!cat) return { ok: false, error: 'Không tìm thấy danh mục.' };
      const [{ count: childCount }, { count: txCount }] = await Promise.all([
        ctx.supabase.from('finance_categories').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('parent_id', cat.id),
        ctx.supabase.from('finance_transactions').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organizationId).eq('category_id', cat.id),
      ]);
      return {
        ok: true,
        normalizedArgs: { category_id: cat.id },
        preview: {
          title: `Xóa danh mục "${cat.name}"`,
          summary: `Xóa "${cat.name}" (${childCount ?? 0} mục con, ${txCount ?? 0} giao dịch liên quan).`,
          fields: [
            { label: 'Danh mục', value: cat.name },
            { label: 'Mục con bị xóa theo', value: String(childCount ?? 0) },
            { label: 'Giao dịch giữ lịch sử text', value: String(txCount ?? 0) },
          ],
          warning: (childCount ?? 0) > 0 ? 'Các mục con thuộc nhóm này sẽ bị xóa vĩnh viễn.' : undefined,
          confirmLabel: 'Xác nhận xóa',
        },
      };
    },
    async execute(ctx, args) {
      const { error } = await ctx.supabase.from('finance_categories').delete().eq('id', String(args.category_id)).eq('organization_id', ctx.organizationId);
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không xóa được danh mục.') };
      return { ok: true, mutated: true, outcome: 'deleted', label: 'Xóa danh mục', summary: 'Đã xóa danh mục thu chi.', modules: ['finance'] };
    },
  },
  {
    name: 'reset_default_finance_categories',
    description: 'Khôi phục cây danh mục thu chi về mẫu mặc định của hệ thống (nguyên tử, yêu cầu xác nhận).',
    parameters: { type: 'object', properties: {} },
    modules: ['finance'],
    authorize: ctx => ctx.isAdminOrOwner,
    resolveRisk: () => ({ mode: 'confirm', category: 'bulk' }),
    async preview() {
      return {
        ok: true,
        normalizedArgs: {},
        preview: {
          title: 'Khôi phục danh mục thu chi mẫu',
          summary: 'Thay toàn bộ danh mục thu chi hiện tại bằng bộ mẫu mặc định của Yoogi.',
          fields: [{ label: 'Tác động', value: 'Giao dịch cũ vẫn giữ nguyên tên danh mục lịch sử (snapshot).' }],
          warning: 'Các danh mục tùy chỉnh hiện tại sẽ bị thay thế.',
          confirmLabel: 'Xác nhận khôi phục mẫu',
        },
      };
    },
    async execute(ctx) {
      const { error } = await ctx.supabase.rpc('reset_finance_categories_to_default', { p_org_id: ctx.organizationId });
      if (error) return { ok: false, error: safeErrorMessage(error, 'Không khôi phục được danh mục mẫu.') };
      return { ok: true, mutated: true, outcome: 'updated', label: 'Danh mục thu chi', summary: 'Đã khôi phục bộ danh mục thu chi mẫu mặc định.', modules: ['finance'] };
    },
  },
];
