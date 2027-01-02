'use server';

import { createClient } from '@/utils/supabase/server';
import { getCurrentOrganizationContext } from '@/services/organization.service';
import { revalidatePath } from 'next/cache';

// --- VENUES ---

export async function addVenueAction(data: { name: string; address?: string; status?: string; image_url?: string; image_position?: string }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();

  const insertPayload: any = {
    organization_id: context.organization.id,
    name: data.name,
    address: data.address,
    status: data.status || 'active'
  };
  if (data.image_url !== undefined) {
    insertPayload.image_url = data.image_url;
  }
  if (data.image_position !== undefined) {
    insertPayload.image_position = data.image_position;
  }

  let { data: newVenue, error } = await supabase
    .from('venues')
    .insert(insertPayload)
    .select('id')
    .single();

  if (error && error.message.includes('image_position')) {
    delete insertPayload.image_position;
    const retry = await supabase
      .from('venues')
      .insert(insertPayload)
      .select('id')
      .single();
    newVenue = retry.data;
    error = retry.error;
  }

  if (error && error.message.includes('image_url')) {
    delete insertPayload.image_url;
    const retry = await supabase
      .from('venues')
      .insert(insertPayload)
      .select('id')
      .single();
    newVenue = retry.data;
    error = retry.error;
  }

  if (error) return { success: false, error: error.message };

  revalidatePath('/training');
  return { success: true, venueId: newVenue?.id };
}

export async function updateVenueAction(id: string, data: { name: string; address?: string; status?: string; image_url?: string; image_position?: string }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();

  const updatePayload: any = { ...data };

  let { error } = await supabase.from('venues')
    .update(updatePayload)
    .eq('id', id)
    .eq('organization_id', context.organization.id);

  if (error && error.message.includes('image_position')) {
    delete updatePayload.image_position;
    const retry = await supabase.from('venues')
      .update(updatePayload)
      .eq('id', id)
      .eq('organization_id', context.organization.id);
    error = retry.error;
  }

  if (error && error.message.includes('image_url')) {
    delete updatePayload.image_url;
    const retry = await supabase.from('venues')
      .update(updatePayload)
      .eq('id', id)
      .eq('organization_id', context.organization.id);
    error = retry.error;
  }

  if (error) return { success: false, error: error.message };

  revalidatePath('/training');
  return { success: true };
}

export async function updateVenueImagePositionAction(id: string, position: string) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();
  const { error } = await supabase.from('venues')
    .update({ image_position: position })
    .eq('id', id)
    .eq('organization_id', context.organization.id);

  if (error) {
    if (error.message.includes('image_position')) {
      return {
        success: false,
        error: "Cột 'image_position' chưa có trong database. Vui lòng chạy lệnh SQL migration 034 trong Supabase SQL Editor."
      };
    }
    return { success: false, error: error.message };
  }
  revalidatePath('/training');
  return { success: true };
}

export async function uploadVenueImageAction(venueId: string, formData: FormData) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization || !context.membership) return { success: false, error: 'Access Denied' };

  if (context.membership.role !== 'owner' && context.membership.role !== 'admin') {
    return { success: false, error: 'Permission Denied' };
  }

  const imageFile = formData.get('image');
  if (!(imageFile instanceof File) || imageFile.size === 0) {
    return { success: false, error: 'File ảnh không hợp lệ' };
  }

  if (imageFile.size > 5 * 1024 * 1024) {
    return { success: false, error: 'Kích thước ảnh không được vượt quá 5MB.' };
  }

  const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  if (!ALLOWED_MIME_TYPES.includes(imageFile.type)) {
    return { success: false, error: 'Định dạng ảnh không được hỗ trợ (chỉ chấp nhận JPG, PNG, WEBP).' };
  }

  const supabase = await createClient();
  const fileExt = imageFile.type === 'image/jpeg' ? 'jpg' : imageFile.type === 'image/png' ? 'png' : 'webp';
  const fileName = `venue-${venueId}-${crypto.randomUUID()}.${fileExt}`;
  const filePath = `venues/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from('avatars')
    .upload(filePath, imageFile, {
      cacheControl: '3600',
      upsert: true,
      contentType: imageFile.type,
    });

  if (uploadError) {
    console.error('Upload venue image error:', uploadError);
    return { success: false, error: 'Không thể tải ảnh địa điểm lên.' };
  }

  const { data: publicUrlData } = supabase.storage
    .from('avatars')
    .getPublicUrl(filePath);

  const imageUrl = publicUrlData.publicUrl;

  const { error: updateError } = await supabase
    .from('venues')
    .update({ image_url: imageUrl })
    .eq('id', venueId)
    .eq('organization_id', context.organization.id);

  if (updateError) {
    console.error('Update venue image_url error:', updateError);
    return { success: false, error: 'Tải ảnh lên thành công nhưng không thể cập nhật địa điểm.' };
  }

  revalidatePath('/training');
  return { success: true, imageUrl };
}

export async function importVenuesBatchAction(venues: any[]) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();

  const { data, error } = await supabase.rpc('import_venues_batch', {
    p_org_id: context.organization.id,
    p_venues: venues,
    p_summary: `Import Excel ${venues.length} địa điểm`
  });

  if (error) {
    return { success: false, error: error.message };
  }

  if (data && data.success) {
    revalidatePath('/training');
    revalidatePath('/students');
    revalidatePath('/dashboard');
    return { success: true, count: data.count };
  }

  return { success: false, error: data?.error || 'Unknown error during import' };
}

// --- CLASSES ---

export async function addClassAction(data: {
  name: string;
  venue_id: string;
  status: string;
  default_tuition_fee?: number;
  initial_schedules?: Array<{ day_of_week: number; start_time: string; end_time: string }>;
}) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'owner' && context.membership?.role !== 'admin') {
    return { success: false, error: 'Chỉ Admin hoặc Chủ sở hữu mới có quyền thay đổi thông tin và học phí lớp học.' };
  }

  if (!data.name || data.name.trim().length === 0) {
    return { success: false, error: 'Tên lớp học không được để trống.' };
  }

  // Normalize & validate optional initial schedules
  const seenKeys = new Set<string>();
  const validSchedules: Array<{ day_of_week: number; start_time: string; end_time: string }> = [];
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const raw of data.initial_schedules ?? []) {
    const start = String(raw.start_time ?? '').slice(0, 5);
    const end = String(raw.end_time ?? '').slice(0, 5);
    const day = Number(raw.day_of_week);
    if (!Number.isInteger(day) || day < 0 || day > 6 || !timePattern.test(start) || !timePattern.test(end)) {
      return { success: false, error: 'Ngày hoặc giờ học không hợp lệ.' };
    }
    if (end <= start) {
      return { success: false, error: 'Giờ kết thúc phải sau giờ bắt đầu.' };
    }
    const key = `${day}|${start}|${end}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      validSchedules.push({ day_of_week: day, start_time: start, end_time: end });
    }
  }

  if (data.status === 'active' && validSchedules.length === 0) {
    return { success: false, error: 'Lớp đang hoạt động cần có ít nhất một lịch học. Vui lòng thêm lịch học bên dưới hoặc chọn trạng thái "Ngừng hoạt động".' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  const { data: venue, error: venueError } = await supabase
    .from('venues')
    .select('id')
    .eq('id', data.venue_id)
    .eq('organization_id', orgId)
    .single();

  if (venueError || !venue) {
    return { success: false, error: 'Địa điểm không thuộc tổ chức hiện tại.' };
  }

  const firstSchedule = validSchedules[0];
  const { data: newClass, error } = await supabase.from('venue_classes').insert({
    organization_id: orgId,
    venue_id: data.venue_id,
    name: data.name.trim(),
    status: 'inactive',
    default_tuition_fee: Math.max(0, Number(data.default_tuition_fee) || 0),
    start_time: firstSchedule?.start_time ?? '18:00',
    end_time: firstSchedule?.end_time ?? '20:00'
  }).select().single();

  if (error || !newClass) return { success: false, error: error?.message || 'Không thể tạo lớp học.' };

  // Save initial recurring schedules grouped by time slot; roll back the new class if any slot fails.
  if (validSchedules.length > 0) {
    const groups = new Map<string, { start: string; end: string; days: number[] }>();
    for (const sch of validSchedules) {
      const slotKey = `${sch.start_time}|${sch.end_time}`;
      const existing = groups.get(slotKey);
      if (existing) existing.days.push(sch.day_of_week);
      else groups.set(slotKey, { start: sch.start_time, end: sch.end_time, days: [sch.day_of_week] });
    }

    for (const group of groups.values()) {
      const { error: scheduleError } = await supabase.rpc('save_recurring_schedule', {
        p_org_id: orgId,
        p_schedule_id: null,
        p_class_id: newClass.id,
        p_venue_id: data.venue_id,
        p_days: group.days,
        p_start: group.start,
        p_end: group.end,
        p_coaches: [],
        p_effective_from: null,
        p_effective_until: null,
        p_keep_dates: false,
      });

      if (scheduleError) {
        await supabase.from('venue_classes').delete().eq('id', newClass.id).eq('organization_id', orgId);
        return {
          success: false,
          error: scheduleError.code === 'P0001'
            ? scheduleError.message
            : 'Không lưu được lịch học. Đã hủy tạo lớp.',
        };
      }
    }
  }

  if (data.status === 'active') {
    const { error: activateError } = await supabase
      .from('venue_classes')
      .update({ status: 'active' })
      .eq('id', newClass.id)
      .eq('organization_id', orgId);
    if (activateError) {
      return { success: false, error: `Đã tạo lớp và lịch học nhưng chưa kích hoạt được lớp: ${activateError.message}` };
    }
  }

  revalidatePath('/training');
  revalidatePath(`/training/${data.venue_id}`);
  revalidatePath('/classes');
  revalidatePath('/schedule');
  revalidatePath('/dashboard');
  revalidatePath('/attendance');
  return { success: true, classId: newClass.id };
}

export async function updateClassAction(id: string, data: { name: string; venue_id: string; status: string; default_tuition_fee?: number }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'owner' && context.membership?.role !== 'admin') {
    return { success: false, error: 'Chỉ Admin hoặc Chủ sở hữu mới có quyền thay đổi thông tin và học phí lớp học.' };
  }

  if (!data.name || data.name.trim().length === 0) {
    return { success: false, error: 'Tên lớp học không được để trống.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  // Validate ACTIVE status requires at least one active schedule
  if (data.status === 'active') {
    const { data: activeSchedules } = await supabase
      .from('schedules')
      .select('id')
      .eq('class_id', id)
      .eq('organization_id', orgId)
      .eq('status', 'active')
      .limit(1);

    if (!activeSchedules || activeSchedules.length === 0) {
      return { success: false, error: 'Lớp đang hoạt động cần có ít nhất một lịch học.' };
    }
  }

  const { data: venue, error: venueError } = await supabase
    .from('venues')
    .select('id')
    .eq('id', data.venue_id)
    .eq('organization_id', orgId)
    .single();

  if (venueError || !venue) {
    return { success: false, error: 'Địa điểm không thuộc tổ chức hiện tại.' };
  }

  const { data: existingClass, error: classError } = await supabase
    .from('venue_classes')
    .select('id')
    .eq('id', id)
    .eq('organization_id', orgId)
    .single();

  if (classError || !existingClass) {
    return { success: false, error: 'Lớp không tồn tại hoặc không thuộc tổ chức hiện tại.' };
  }

  const { error } = await supabase.from('venue_classes')
    .update({
      name: data.name.trim(),
      venue_id: data.venue_id,
      status: data.status,
      default_tuition_fee: Math.max(0, Number(data.default_tuition_fee) || 0)
    })
    .eq('id', id)
    .eq('organization_id', orgId);

  if (error) return { success: false, error: error.message };

  // Note: Coach updates are now handled separately

  revalidatePath('/training');
  return { success: true };
}

export async function deleteClassAction(id: string) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'owner' && context.membership?.role !== 'admin') {
    return { success: false, error: 'Chỉ Admin hoặc Chủ sở hữu mới có quyền xóa lớp học.' };
  }

  if (!id || id.trim().length === 0) {
    return { success: false, error: 'Mã lớp học không hợp lệ.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  const { data: deletedClass, error } = await supabase
    .from('venue_classes')
    .delete()
    .eq('id', id)
    .eq('organization_id', orgId)
    .select('id, venue_id')
    .maybeSingle();

  if (error) return { success: false, error: error.message };

  if (!deletedClass) {
    return { success: false, error: 'Lớp không tồn tại hoặc không thuộc tổ chức hiện tại.' };
  }

  revalidatePath('/training');
  if (deletedClass.venue_id) {
    revalidatePath(`/training/${deletedClass.venue_id}`);
  }
  revalidatePath('/classes');
  revalidatePath('/schedule');
  revalidatePath('/dashboard');
  revalidatePath('/attendance');
  revalidatePath('/tuition');
  revalidatePath('/students');
  return { success: true };
}

// --- STUDENTS ---

export async function addStudentAction(data: { name: string; nickname?: string; phone?: string; parent_name?: string; parent_phone?: string; dob: string; current_belt_id?: string | null; venue_id: string; class_id?: string }) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (!data.name || data.name.trim().length === 0) {
    return { success: false, error: 'Tên học viên không được để trống.' };
  }
  if (!data.dob || data.dob.trim().length === 0) {
    return { success: false, error: 'Ngày sinh không được để trống.' };
  }
  if (!data.venue_id) {
    return { success: false, error: 'Địa điểm học không được để trống.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  const { data: venue, error: venueError } = await supabase
    .from('venues')
    .select('id')
    .eq('id', data.venue_id)
    .eq('organization_id', orgId)
    .single();

  if (venueError || !venue) {
    return { success: false, error: 'Địa điểm không thuộc tổ chức hiện tại.' };
  }

  if (data.class_id) {
    const { data: classData, error: classError } = await supabase
      .from('venue_classes')
      .select('id, venue_id, status')
      .eq('id', data.class_id)
      .eq('organization_id', orgId)
      .single();

    if (classError || !classData) {
      return { success: false, error: 'Lớp không tồn tại hoặc không thuộc tổ chức hiện tại.' };
    }
    if (classData.venue_id !== data.venue_id) {
      return { success: false, error: 'Lớp không thuộc địa điểm của học viên.' };
    }
    if (classData.status !== 'active') {
      return { success: false, error: 'Lớp không còn hoạt động.' };
    }
  }

  const { data: newStudent, error } = await supabase.from('students').insert({
    organization_id: orgId,
    name: data.name.trim(),
    nickname: (data.nickname || '').trim(),
    phone: data.phone,
    parent_name: data.parent_name,
    parent_phone: data.parent_phone,
    dob: data.dob,
    current_belt_id: data.current_belt_id || null,
    venue_id: data.venue_id || null,
    status: 'active'
  }).select().single();

  if (error) return { success: false, error: error.message };

  if (data.class_id && newStudent) {
    await supabase.from('class_students').insert({
      organization_id: orgId,
      student_id: newStudent.id,
      class_id: data.class_id,
      status: 'active'
    });
  }

  revalidatePath('/training');
  return { success: true };
}

export async function updateStudentAction(
  id: string,
  data: {
    name: string;
    nickname?: string;
    phone?: string;
    parent_name?: string;
    parent_phone?: string;
    dob: string;
    status?: string;
    current_belt_id?: string | null;
    venue_id: string;
  },
  newClassId?: string
) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();
  const orgId = context.organization.id;

  const safeData = { ...data };
  delete (safeData as any).organization_id;
  delete (safeData as any).id;
  safeData.name = safeData.name.trim();

  const { error } = await supabase.from('students')
    .update(safeData)
    .eq('id', id)
    .eq('organization_id', orgId);

  if (error) return { success: false, error: error.message };

  if (newClassId !== undefined) {
    if (newClassId) {
      const { data: classData, error: classError } = await supabase
        .from('venue_classes')
        .select('id, venue_id, status')
        .eq('id', newClassId)
        .eq('organization_id', orgId)
        .single();

      if (classError || !classData) {
        return { success: false, error: 'Lớp không tồn tại hoặc không thuộc tổ chức hiện tại.' };
      }
      if (classData.venue_id !== data.venue_id) {
        return { success: false, error: 'Lớp không thuộc địa điểm của học viên.' };
      }
      if (classData.status !== 'active') {
        return { success: false, error: 'Lớp không còn hoạt động.' };
      }
    }

    const { data: currentActive } = await supabase
      .from('class_students')
      .select('id, class_id')
      .eq('student_id', id)
      .eq('status', 'active')
      .eq('organization_id', orgId);

    const currentClassId = currentActive && currentActive.length > 0 ? currentActive[0].class_id : null;

    if (newClassId !== currentClassId) {
      // Ensure any current active classes are dropped (enforce 1 active class rule)
      await supabase
        .from('class_students')
        .update({ status: 'dropped' })
        .eq('student_id', id)
        .eq('status', 'active')
        .eq('organization_id', orgId);

      if (newClassId) {
        await supabase
          .from('class_students')
          .insert({
            organization_id: orgId,
            student_id: id,
            class_id: newClassId,
            status: 'active'
          });
      }
    }
  }

  revalidatePath('/training');
  return { success: true };
}

export async function deleteStudentAction(id: string) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();

  const { error } = await supabase.from('students')
    .delete()
    .eq('id', id)
    .eq('organization_id', context.organization.id);

  if (error) return { success: false, error: error.message };

  revalidatePath('/training');
  return { success: true };
}

export async function unenrollStudentAction(studentId: string, classId: string) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();

  const { error } = await supabase.from('class_students')
    .update({ status: 'dropped' })
    .eq('student_id', studentId)
    .eq('class_id', classId)
    .eq('organization_id', context.organization.id);

  if (error) return { success: false, error: error.message };

  revalidatePath('/training');
  return { success: true };
}

export async function bulkEnrollStudentsAction(classId: string, studentIds: string[]) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  if (context.membership?.role !== 'owner' && context.membership?.role !== 'admin') {
    return { success: false, error: 'Chỉ Admin hoặc Chủ sở hữu mới có quyền xếp lớp hàng loạt.' };
  }

  const uniqueStudentIds = Array.from(new Set(studentIds.filter((id) => typeof id === 'string' && id.trim().length > 0)));
  if (!classId || uniqueStudentIds.length === 0) {
    return { success: false, error: 'Vui lòng chọn lớp học và ít nhất một học viên.' };
  }

  const supabase = await createClient();
  const orgId = context.organization.id;

  const { data: classData, error: classError } = await supabase
    .from('venue_classes')
    .select('id, name, venue_id, status')
    .eq('id', classId)
    .eq('organization_id', orgId)
    .maybeSingle();

  if (classError || !classData) {
    return { success: false, error: 'Lớp học không tồn tại hoặc không thuộc tổ chức hiện tại.' };
  }
  if (classData.status !== 'active') {
    return { success: false, error: 'Không thể xếp học viên vào lớp đã ngừng hoạt động.' };
  }

  const { data: validStudents, error: studentsError } = await supabase
    .from('students')
    .select('id')
    .eq('organization_id', orgId)
    .eq('venue_id', classData.venue_id)
    .in('id', uniqueStudentIds);

  if (studentsError) {
    return { success: false, error: studentsError.message };
  }

  const validIds = (validStudents || []).map((s) => s.id);
  if (validIds.length === 0) {
    return { success: false, error: 'Không tìm thấy học viên hợp lệ tại cơ sở này.' };
  }

  // Enforce the 1-active-class rule consistently with updateStudentAction:
  // mark any active enrollment in a DIFFERENT class as dropped before activating this class.
  const { error: dropError } = await supabase
    .from('class_students')
    .update({ status: 'dropped' })
    .eq('organization_id', orgId)
    .eq('status', 'active')
    .neq('class_id', classId)
    .in('student_id', validIds);

  if (dropError) {
    return { success: false, error: dropError.message };
  }

  const rows = validIds.map((studentId) => ({
    organization_id: orgId,
    class_id: classId,
    student_id: studentId,
    status: 'active',
  }));

  const { error: upsertError } = await supabase
    .from('class_students')
    .upsert(rows, { onConflict: 'class_id,student_id' });

  if (upsertError) {
    return { success: false, error: upsertError.message };
  }

  revalidatePath('/training');
  revalidatePath(`/training/${classData.venue_id}`);
  revalidatePath(`/training/${classData.venue_id}/classes/${classId}`);
  revalidatePath('/students');
  revalidatePath('/dashboard');
  revalidatePath('/attendance');
  revalidatePath('/tuition');

  return { success: true, count: validIds.length, className: classData.name };
}

export async function importStudentsBatchAction(students: any[]) {
  const context = await getCurrentOrganizationContext();
  if (!context || !context.organization) return { success: false, error: 'Access Denied' };

  const supabase = await createClient();

  const { data, error } = await supabase.rpc('import_students_batch', {
    p_org_id: context.organization.id,
    p_students: students,
    p_summary: `Import Excel ${students.length} học viên`
  });

  if (error) {
    return { success: false, error: error.message };
  }

  if (data && data.success) {
    revalidatePath('/training');
    revalidatePath('/students');
    revalidatePath('/dashboard');
    return { success: true, count: data.count };
  }

  return { success: false, error: data?.error || 'Unknown error during import' };
}
