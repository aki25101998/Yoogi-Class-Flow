'use server';

import { createClient } from '@/utils/supabase/server';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { revalidatePath } from 'next/cache';
import { getBeltTemplate } from '@/constants/belt-templates';

export async function getBeltsAction() {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();
  // Ensure we don't return cached data by using Supabase, Next.js cache can be tricky but usually this is dynamic
  const { data, error } = await supabase
    .from('organization_belts')
    .select('*')
    .eq('organization_id', context.organization.id)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true }); // Secondary sort fallback

  if (error) return { success: false, error: error.message };
  return { success: true, data };
}

export async function addBeltsAction(data: { names: string[]; is_active: boolean }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Bạn không có quyền thực hiện thao tác này.' };
  }

  const validNames = data.names.map(n => n.trim()).filter(n => n.length > 0);
  if (validNames.length === 0) {
    return { success: false, error: 'Vui lòng nhập ít nhất một tên cấp đai hợp lệ.' };
  }

  // Check for duplicate names in the input
  const uniqueNames = new Set(validNames);
  if (uniqueNames.size !== validNames.length) {
    return { success: false, error: 'Có tên cấp đai bị trùng trong danh sách.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  // 1. Get MAX(display_order)
  const { data: maxOrderData, error: maxError } = await supabase
    .from('organization_belts')
    .select('display_order')
    .eq('organization_id', orgId)
    .order('display_order', { ascending: false })
    .limit(1)
    .single();

  let startOrder = 1;
  if (!maxError && maxOrderData) {
    startOrder = maxOrderData.display_order + 1;
  }

  const rows = validNames.map((name, index) => ({
    organization_id: orgId,
    name,
    display_order: startOrder + index,
    is_active: data.is_active
  }));

  // 2. Insert multiple records
  const { data: createdBelts, error } = await supabase
    .from('organization_belts')
    .insert(rows)
    .select();

  if (error) {
    console.error('addBeltsAction error:', error);
    return { success: false, error: 'Không thể thêm cấp đai. Lỗi hệ thống hoặc sai quyền.' };
  }
  
  // NOTE: revalidatePath might not be strictly needed if client does local state update,
  // but it's good practice to keep server cache in sync
  revalidatePath('/settings/belts');
  return { success: true, data: createdBelts };
}

export async function updateBeltAction(id: string, data: { name?: string; display_order?: number; is_active?: boolean }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Bạn không có quyền thực hiện thao tác này.' };
  }

  const safeData = { ...data };
  delete (safeData as any).organization_id;

  if (safeData.name !== undefined && safeData.name.trim().length === 0) {
    return { success: false, error: 'Tên cấp đai không được để trống.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  // Handle display_order collision safely
  if (safeData.display_order !== undefined) {
    const { data: currentBelt } = await supabase.from('organization_belts').select('display_order').eq('id', id).single();
    if (currentBelt && currentBelt.display_order !== safeData.display_order) {
      const oldOrder = currentBelt.display_order;
      const newOrder = safeData.display_order;
      
      // Temporary move out of the way
      await supabase.from('organization_belts').update({ display_order: -1 }).eq('id', id);
      
      // Shift other belts to avoid unique constraint violations
      if (newOrder < oldOrder) {
        // Shifting down (display_order increases), must update from bottom up (descending)
        const { data: beltsToShift } = await supabase.from('organization_belts')
          .select('id, display_order')
          .eq('organization_id', orgId)
          .gte('display_order', newOrder)
          .lt('display_order', oldOrder)
          .order('display_order', { ascending: false });
          
        for (const b of beltsToShift || []) {
          await supabase.from('organization_belts').update({ display_order: b.display_order + 1 }).eq('id', b.id);
        }
      } else {
        // Shifting up (display_order decreases), must update from top down (ascending)
        const { data: beltsToShift } = await supabase.from('organization_belts')
          .select('id, display_order')
          .eq('organization_id', orgId)
          .gt('display_order', oldOrder)
          .lte('display_order', newOrder)
          .order('display_order', { ascending: true });
          
        for (const b of beltsToShift || []) {
          await supabase.from('organization_belts').update({ display_order: b.display_order - 1 }).eq('id', b.id);
        }
      }
    }
  }

  const { data: updatedBelt, error } = await supabase.from('organization_belts')
    .update(safeData)
    .eq('id', id)
    .eq('organization_id', orgId)
    .select()
    .single();

  if (error) {
    console.error('updateBeltAction error:', error);
    return { success: false, error: 'Không thể sửa cấp đai. Lỗi hệ thống hoặc sai quyền.' };
  }
  
  revalidatePath('/settings/belts');
  return { success: true, data: updatedBelt };
}

export async function deleteBeltAction(id: string) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Bạn không có quyền thực hiện thao tác này.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  const { count: studentsUsingBelt } = await supabase
    .from('students')
    .select('id', { count: 'exact', head: true })
    .eq('current_belt_id', id)
    .eq('organization_id', orgId);

  if (studentsUsingBelt && studentsUsingBelt > 0) {
    return { 
      success: false, 
      error: `Không thể xóa: Có ${studentsUsingBelt} học viên đang sử dụng cấp đai này. Vui lòng hủy kích hoạt thay vì xóa.` 
    };
  }

  const { error } = await supabase.from('organization_belts')
    .delete()
    .eq('id', id)
    .eq('organization_id', orgId);

  if (error) {
    console.error('deleteBeltAction error:', error);
    return { success: false, error: 'Không thể xóa cấp đai. Lỗi hệ thống hoặc sai quyền.' };
  }
  
  // Normalize remaining belts order in parallel (only rows whose order changed)
  const { data: remainingBelts, error: fetchRemainingError } = await supabase
    .from('organization_belts')
    .select('*')
    .eq('organization_id', orgId)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (fetchRemainingError) {
    console.error('deleteBeltAction fetch remaining error:', fetchRemainingError);
    return { success: false, error: 'Đã xóa cấp đai nhưng không tải lại được danh sách.' };
  }

  const normalized = (remainingBelts || []).map((belt, index) => ({
    ...belt,
    nextOrder: index + 1,
  }));
  const changed = normalized.filter((belt) => belt.display_order !== belt.nextOrder);

  if (changed.length > 0) {
    const results = await Promise.all(
      changed.map((belt) =>
        supabase
          .from('organization_belts')
          .update({ display_order: belt.nextOrder })
          .eq('id', belt.id)
          .eq('organization_id', orgId),
      ),
    );
    const failed = results.find((res) => res.error);
    if (failed?.error) {
      console.error('deleteBeltAction reorder error:', failed.error);
    }
  }

  const finalBelts = normalized.map(({ nextOrder, ...belt }) => ({
    ...belt,
    display_order: nextOrder,
  }));

  revalidatePath('/settings/belts');
  revalidatePath('/students');
  return { success: true, deletedId: id, data: finalBelts };
}

export async function applyBeltTemplateAction(input: { templateKey: string; mode: 'append' | 'replace' }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'admin' && context.membership?.role !== 'owner') {
    return { success: false, error: 'Chỉ Admin hoặc Chủ sở hữu mới có quyền áp dụng mẫu cấp đai.' };
  }

  const template = getBeltTemplate(input.templateKey);
  if (!template) {
    return { success: false, error: 'Không tìm thấy mẫu cấp đai.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

  const { data: existingBelts, error: fetchError } = await supabase
    .from('organization_belts')
    .select('id, name, display_order')
    .eq('organization_id', orgId)
    .order('display_order', { ascending: true });

  if (fetchError) {
    return { success: false, error: fetchError.message };
  }

  const current = existingBelts || [];
  let addedCount = 0;

  if (input.mode === 'replace') {
    const { count: usedCount, error: countError } = await supabase
      .from('students')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)
      .not('current_belt_id', 'is', null);

    if (countError) {
      return { success: false, error: countError.message };
    }
    if ((usedCount ?? 0) > 0) {
      return {
        success: false,
        error: `Có ${usedCount} học viên đang gắn cấp đai hiện tại. Hãy chọn "Thêm cấp đai còn thiếu" để giữ an toàn dữ liệu học viên.`,
      };
    }

    if (current.length > 0) {
      const { error: deleteError } = await supabase
        .from('organization_belts')
        .delete()
        .eq('organization_id', orgId);
      if (deleteError) return { success: false, error: deleteError.message };
    }

    const rows = template.belts.map((name, idx) => ({
      organization_id: orgId,
      name,
      display_order: idx + 1,
      is_active: true,
    }));

    const { error: insertError } = await supabase.from('organization_belts').insert(rows);
    if (insertError) return { success: false, error: insertError.message };
    addedCount = rows.length;
  } else {
    const existingKeys = new Set(current.map((b) => normalize(b.name)));
    const freshNames = template.belts.filter((name) => !existingKeys.has(normalize(name)));
    const maxOrder = current.reduce((max, b) => Math.max(max, Number(b.display_order) || 0), 0);

    if (freshNames.length > 0) {
      const rows = freshNames.map((name, idx) => ({
        organization_id: orgId,
        name,
        display_order: maxOrder + idx + 1,
        is_active: true,
      }));
      const { error: insertError } = await supabase.from('organization_belts').insert(rows);
      if (insertError) return { success: false, error: insertError.message };
      addedCount = rows.length;
    }
  }

  const { data: updatedBelts, error: reloadError } = await supabase
    .from('organization_belts')
    .select('*')
    .eq('organization_id', orgId)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (reloadError) return { success: false, error: reloadError.message };

  revalidatePath('/settings/belts');
  revalidatePath('/students');
  return {
    success: true,
    data: updatedBelts || [],
    addedCount,
    templateName: template.name,
  };
}
