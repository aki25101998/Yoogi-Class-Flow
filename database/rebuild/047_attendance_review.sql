BEGIN;

ALTER TABLE public.session_coaches
  ADD COLUMN IF NOT EXISTS request_reason text,
  ADD COLUMN IF NOT EXISTS requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

ALTER TABLE public.class_sessions ADD COLUMN IF NOT EXISTS attendance_revision integer NOT NULL DEFAULT 0;

DROP POLICY IF EXISTS "Admin can do all on session_coaches" ON public.session_coaches;

CREATE OR REPLACE FUNCTION public.prepare_coach_attendance(p_org_id uuid, p_class_id uuid, p_date date, p_schedule_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_attendance') THEN
    RAISE EXCEPTION 'Bạn không có quyền quản lý công.';
  END IF;
  RETURN (public.resolve_class_occurrence(p_org_id, p_class_id, p_date, p_schedule_id, NULL)).id;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_coach_attendance(uuid, uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepare_coach_attendance(uuid, uuid, date, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.request_coach_attendance(
  p_org_id uuid, p_class_id uuid, p_date date, p_schedule_id uuid, p_session_id uuid, p_reason text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
  v_coach uuid;
  v_session public.class_sessions;
  v_assignment public.session_coaches;
  v_previous jsonb;
  v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF v_reason IS NULL OR length(v_reason) > 500 THEN RAISE EXCEPTION 'Hãy nhập lý do (tối đa 500 ký tự).'; END IF;
  SELECT m.user_id, c.id INTO v_actor, v_coach FROM public.organization_members m
  JOIN public.profiles p ON p.id = m.user_id
  JOIN public.coaches c ON c.organization_member_id = m.id AND c.organization_id = m.organization_id
  WHERE p.auth_user_id = auth.uid() AND m.organization_id = p_org_id AND m.status = 'active' AND c.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Tài khoản chưa có hồ sơ HLV đang hoạt động.'; END IF;

  v_session := public.resolve_class_occurrence(p_org_id, p_class_id, p_date, p_schedule_id, p_session_id);
  IF v_session.status NOT IN ('scheduled', 'checked_in') THEN RAISE EXCEPTION 'Ca dạy đã khóa.'; END IF;
  SELECT * INTO v_assignment FROM public.session_coaches
  WHERE organization_id = p_org_id AND session_id = v_session.id AND coach_id = v_coach AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bạn không có phân công đang hiệu lực trong ca dạy này.'; END IF;
  IF v_assignment.approval_status = 'approved' THEN RAISE EXCEPTION 'Công đã được duyệt.'; END IF;
  IF v_assignment.request_reason = v_reason THEN RETURN v_assignment.id; END IF;
  IF v_assignment.requested_at IS NOT NULL THEN RAISE EXCEPTION 'Ca này đã có yêu cầu đang chờ xử lý.'; END IF;

  v_previous := to_jsonb(v_assignment);
  UPDATE public.session_coaches SET request_reason = v_reason, requested_at = statement_timestamp(),
      approval_status = 'pending', revision = revision + 1
  WHERE id = v_assignment.id RETURNING * INTO v_assignment;
  INSERT INTO public.coach_attendance_events (organization_id, assignment_id, actor_id, event_type, reason, previous_data, event_data)
  VALUES (p_org_id, v_assignment.id, v_actor, 'request', v_reason, v_previous, to_jsonb(v_assignment));
  RETURN v_assignment.id;
END;
$$;
REVOKE ALL ON FUNCTION public.request_coach_attendance(uuid, uuid, date, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_coach_attendance(uuid, uuid, date, uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_coach_attendance(
  p_org_id uuid, p_assignment_id uuid, p_revision integer, p_decision text,
  p_outcome text, p_check_in timestamptz, p_check_out timestamptz, p_reason text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session public.class_sessions;
  v_assignment public.session_coaches;
  v_actor uuid;
  v_reason text := nullif(btrim(p_reason), '');
  v_previous jsonb;
  v_in timestamptz;
  v_out timestamptz;
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_attendance') THEN
    RAISE EXCEPTION 'Bạn không có quyền duyệt công.';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject')
    OR p_outcome IS NULL OR p_outcome NOT IN ('checked_in', 'absent', 'excused')
    OR length(v_reason) > 500 THEN RAISE EXCEPTION 'Kết quả duyệt công không hợp lệ.'; END IF;

  SELECT cs.* INTO v_session FROM public.class_sessions cs
  JOIN public.session_coaches sc ON sc.session_id = cs.id AND sc.organization_id = cs.organization_id
  WHERE sc.id = p_assignment_id AND cs.organization_id = p_org_id FOR UPDATE OF cs;
  IF NOT FOUND OR v_session.status NOT IN ('scheduled', 'checked_in') THEN RAISE EXCEPTION 'Ca chưa tồn tại hoặc đã khóa.'; END IF;
  SELECT * INTO v_assignment FROM public.session_coaches
  WHERE id = p_assignment_id AND organization_id = p_org_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_assignment.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Dữ liệu công đã thay đổi. Hãy tải lại.'; END IF;
  IF v_assignment.approval_status <> 'pending' THEN RAISE EXCEPTION 'Công đã có kết quả duyệt.'; END IF;

  v_in := coalesce(p_check_in, v_assignment.check_in_at);
  v_out := coalesce(p_check_out, v_assignment.check_out_at);
  IF p_decision = 'approve' AND p_outcome = 'checked_in'
    AND (v_in IS NULL OR v_out IS NULL OR v_out < v_in OR v_out > statement_timestamp()) THEN
    RAISE EXCEPTION 'Công có mặt cần hai mốc giờ hợp lệ trong quá khứ.';
  END IF;
  IF (p_decision = 'reject' OR p_outcome <> v_assignment.status OR v_in IS DISTINCT FROM v_assignment.check_in_at
    OR v_out IS DISTINCT FROM v_assignment.check_out_at) AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Hãy nhập lý do điều chỉnh hoặc từ chối.';
  END IF;

  IF p_decision = 'approve' AND p_outcome = 'checked_in' THEN
    v_start := (v_session.date::date + v_session.start_time::time) AT TIME ZONE 'Asia/Ho_Chi_Minh';
    v_end := (v_session.date::date + v_session.end_time::time) AT TIME ZONE 'Asia/Ho_Chi_Minh';
    IF v_end < v_start THEN v_end := v_end + interval '1 day'; END IF;
    IF v_start IS NOT NULL AND v_end IS NOT NULL AND (v_in < v_start - interval '1 day' OR v_out > v_end + interval '1 day') THEN
      RAISE EXCEPTION 'Mốc điều chỉnh phải gần khung giờ ca dạy.';
    END IF;
    UPDATE public.class_sessions SET status = 'checked_in', check_in_time = coalesce(check_in_time, v_in)
    WHERE id = v_session.id AND status = 'scheduled';
  END IF;

  SELECT id INTO v_actor FROM public.profiles WHERE auth_user_id = auth.uid();
  v_previous := to_jsonb(v_assignment);
  UPDATE public.session_coaches SET
    status = CASE WHEN p_decision = 'approve' THEN p_outcome ELSE status END,
    check_in_at = CASE WHEN p_decision = 'approve' AND p_outcome = 'checked_in' THEN v_in ELSE check_in_at END,
    check_out_at = CASE WHEN p_decision = 'approve' AND p_outcome = 'checked_in' THEN v_out ELSE check_out_at END,
    late_minutes = CASE WHEN v_start IS NOT NULL THEN greatest(0, floor(extract(epoch FROM (v_in - v_start)) / 60)::integer) ELSE late_minutes END,
    early_leave_minutes = CASE WHEN v_end IS NOT NULL THEN greatest(0, floor(extract(epoch FROM (v_end - v_out)) / 60)::integer) ELSE early_leave_minutes END,
    approval_status = CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
    request_reason = NULL, requested_at = NULL, reviewed_by = v_actor, reviewed_at = statement_timestamp(),
    revision = revision + 1
  WHERE id = v_assignment.id RETURNING * INTO v_assignment;
  INSERT INTO public.coach_attendance_events (organization_id, assignment_id, actor_id, event_type, reason, previous_data, event_data)
  VALUES (p_org_id, v_assignment.id, v_actor, p_decision, v_reason, v_previous, to_jsonb(v_assignment));
  RETURN v_assignment.id;
END;
$$;
REVOKE ALL ON FUNCTION public.review_coach_attendance(uuid, uuid, integer, text, text, timestamptz, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_coach_attendance(uuid, uuid, integer, text, text, timestamptz, timestamptz, text) TO authenticated;

DROP POLICY IF EXISTS "Coaches can insert student_session_attendance" ON public.student_session_attendance;
DROP POLICY IF EXISTS "Coaches can update student_session_attendance" ON public.student_session_attendance;

CREATE OR REPLACE FUNCTION public.save_student_attendance(p_organization_id uuid, p_session_id uuid, p_records jsonb)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
  v_session public.class_sessions;
BEGIN
  SELECT m.user_id INTO v_actor FROM public.organization_members m JOIN public.profiles p ON p.id = m.user_id
  WHERE p.auth_user_id = auth.uid() AND m.organization_id = p_organization_id AND m.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Bạn không thuộc tổ chức này.'; END IF;
  SELECT * INTO v_session FROM public.class_sessions WHERE id = p_session_id AND organization_id = p_organization_id FOR UPDATE;
  IF NOT FOUND OR v_session.status NOT IN ('scheduled', 'checked_in') THEN RAISE EXCEPTION 'Ca không tồn tại hoặc đã khóa điểm danh.'; END IF;

  IF NOT public.has_workspace_permission(p_organization_id, 'manage_attendance') AND NOT EXISTS (
    SELECT 1 FROM public.session_coaches sc JOIN public.coaches c ON c.id = sc.coach_id AND c.organization_id = sc.organization_id
    WHERE sc.session_id = p_session_id AND sc.organization_id = p_organization_id AND sc.removed_at IS NULL
      AND sc.status = 'checked_in' AND c.status = 'active' AND sc.coach_id IN (SELECT public.get_my_coach_id())
  ) AND NOT (
    v_session.status = 'checked_in' AND EXISTS (SELECT 1 FROM public.get_my_coach_id() mine WHERE mine = v_session.coach_id)
    AND NOT EXISTS (SELECT 1 FROM public.session_coaches sc WHERE sc.session_id = p_session_id AND sc.coach_id = v_session.coach_id)
  ) THEN RAISE EXCEPTION 'Chỉ HLV đã vào ca và người quản lý được lưu điểm danh.'; END IF;

  IF jsonb_typeof(p_records) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Danh sách điểm danh không hợp lệ.'; END IF;
  IF jsonb_array_length(p_records) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Số học viên điểm danh không hợp lệ.'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_records) AS r(student_id uuid, status text, note text)
    WHERE r.status IS NULL OR r.status NOT IN ('present', 'absent', 'late', 'excused', 'pending')
      OR NOT EXISTS (SELECT 1 FROM public.class_students cs WHERE cs.organization_id = p_organization_id
        AND cs.class_id = v_session.class_id AND cs.student_id = r.student_id AND cs.status = 'active')
    GROUP BY r.student_id
  ) OR (SELECT count(DISTINCT (r->>'student_id')::uuid) FROM jsonb_array_elements(p_records) r) <> jsonb_array_length(p_records) THEN
    RAISE EXCEPTION 'Danh sách có học viên không hợp lệ. Hãy tải lại.';
  END IF;

  INSERT INTO public.student_session_attendance (organization_id, session_id, student_id, status, note, marked_by, marked_at)
  SELECT p_organization_id, p_session_id, r.student_id, CASE WHEN r.status = 'pending' THEN 'present' ELSE r.status END,
    r.note, v_actor, statement_timestamp() FROM jsonb_to_recordset(p_records) AS r(student_id uuid, status text, note text)
  ON CONFLICT (session_id, student_id) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
    marked_by = EXCLUDED.marked_by, marked_at = EXCLUDED.marked_at, updated_at = EXCLUDED.marked_at;
  UPDATE public.class_sessions SET attendance_revision = attendance_revision + 1 WHERE id = p_session_id;
  RETURN json_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.save_student_attendance(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_student_attendance(uuid, uuid, jsonb) TO authenticated;

COMMIT;
