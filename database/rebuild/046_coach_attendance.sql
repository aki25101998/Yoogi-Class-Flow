BEGIN;

ALTER TABLE public.session_coaches
  ADD COLUMN IF NOT EXISTS assignment_role text NOT NULL DEFAULT 'HEAD_COACH',
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS check_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS check_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS late_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS early_leave_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS session_coaches_organization_id_key
  ON public.session_coaches(organization_id, id);
CREATE INDEX IF NOT EXISTS session_coaches_organization_coach_idx
  ON public.session_coaches(organization_id, coach_id, session_id);
CREATE INDEX IF NOT EXISTS class_sessions_organization_date_idx
  ON public.class_sessions(organization_id, date);

CREATE TABLE IF NOT EXISTS public.coach_attendance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('check_in', 'check_out', 'substitute', 'request', 'approve', 'reject', 'correct')),
  reason text,
  previous_data jsonb,
  event_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, assignment_id)
    REFERENCES public.session_coaches(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS coach_attendance_events_assignment_idx
  ON public.coach_attendance_events (organization_id, assignment_id, created_at);

ALTER TABLE public.coach_attendance_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_workspace_permission(p_org_id uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE p.auth_user_id = auth.uid() AND m.organization_id = p_org_id AND m.status = 'active'
      AND (m.role IN ('owner', 'admin') OR m.permissions ? p_permission)
  );
$$;
REVOKE ALL ON FUNCTION public.has_workspace_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_workspace_permission(uuid, text) TO authenticated;

DROP POLICY IF EXISTS "Coaches can insert checkin on class_sessions" ON public.class_sessions;
DROP POLICY IF EXISTS "Coaches can update checkin on class_sessions" ON public.class_sessions;
DROP POLICY IF EXISTS "Coaches can insert own session_coaches" ON public.session_coaches;
DROP POLICY IF EXISTS "Coaches can update own session_coaches" ON public.session_coaches;
DROP POLICY IF EXISTS "Members can view session_coaches" ON public.session_coaches;
DROP POLICY IF EXISTS "Read own or managed session coaches" ON public.session_coaches;
CREATE POLICY "Read own or managed session coaches" ON public.session_coaches FOR SELECT TO authenticated
USING (
  (organization_id IN (SELECT public.get_user_organizations())
   AND coach_id IN (SELECT public.get_my_coach_id()))
  OR public.has_workspace_permission(organization_id, 'manage_attendance')
  OR public.has_workspace_permission(organization_id, 'manage_schedule')
  OR public.has_workspace_permission(organization_id, 'view_payroll')
);

DROP POLICY IF EXISTS "Read own or managed attendance events" ON public.coach_attendance_events;
CREATE POLICY "Read own or managed attendance events" ON public.coach_attendance_events FOR SELECT TO authenticated
USING (
  public.has_workspace_permission(organization_id, 'manage_attendance')
  OR EXISTS (
    SELECT 1 FROM public.session_coaches sc
    WHERE sc.id = assignment_id AND sc.organization_id = coach_attendance_events.organization_id
      AND sc.coach_id IN (SELECT public.get_my_coach_id())
  )
);
GRANT SELECT ON public.coach_attendance_events TO authenticated;

DROP POLICY IF EXISTS "View directly assigned schedules" ON public.schedules;
CREATE POLICY "View directly assigned schedules" ON public.schedules FOR SELECT TO authenticated
USING (
  public.has_workspace_permission(organization_id, 'manage_schedule')
  OR public.has_workspace_permission(organization_id, 'manage_attendance')
  OR (
    organization_id IN (SELECT public.get_user_organizations()) AND EXISTS (
      SELECT 1 FROM public.schedule_coaches sc
      WHERE sc.organization_id = schedules.organization_id AND sc.schedule_id = schedules.id
        AND sc.coach_id IN (SELECT public.get_my_coach_id())
    )
  )
);

DROP POLICY IF EXISTS "View sessions for schedule or attendance management" ON public.class_sessions;
CREATE POLICY "View sessions for schedule or attendance management" ON public.class_sessions FOR SELECT TO authenticated
USING (
  public.has_workspace_permission(organization_id, 'manage_schedule')
  OR public.has_workspace_permission(organization_id, 'manage_attendance')
);

-- Internal helper shared by the transactional attendance and schedule actions.
CREATE OR REPLACE FUNCTION public.resolve_class_occurrence(
  p_org_id uuid, p_class_id uuid, p_date date, p_schedule_id uuid, p_session_id uuid
)
RETURNS public.class_sessions LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_session public.class_sessions;
  v_schedule public.schedules;
  v_primary uuid;
BEGIN
  IF p_org_id IS NULL OR p_class_id IS NULL OR p_date IS NULL THEN
    RAISE EXCEPTION 'Thiếu thông tin ca dạy.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || left(p_date::text, 7), 49));

  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_session FROM public.class_sessions
    WHERE id = p_session_id AND organization_id = p_org_id AND class_id = p_class_id AND date = p_date::text
      AND schedule_id IS NOT DISTINCT FROM p_schedule_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy ca dạy đã chọn.'; END IF;
    RETURN v_session;
  END IF;

  SELECT * INTO v_schedule FROM public.schedules
  WHERE id = p_schedule_id AND organization_id = p_org_id AND class_id = p_class_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy lịch dạy đã chọn.'; END IF;

  SELECT * INTO v_session FROM public.class_sessions
  WHERE organization_id = p_org_id AND class_id = p_class_id AND schedule_id = p_schedule_id AND date = p_date::text
  FOR UPDATE;
  IF FOUND THEN RETURN v_session; END IF;

  IF v_schedule.status IS DISTINCT FROM 'active'
    OR v_schedule.day_of_week IS DISTINCT FROM extract(dow FROM p_date)::integer
    OR v_schedule.effective_from > p_date OR v_schedule.effective_until < p_date THEN
    RAISE EXCEPTION 'Lịch dạy không có hiệu lực vào ngày đã chọn.';
  END IF;

  SELECT sc.coach_id INTO v_primary FROM public.schedule_coaches sc
  WHERE sc.schedule_id = v_schedule.id AND sc.organization_id = p_org_id
  ORDER BY (sc.role = 'HEAD_COACH') DESC, (sc.coach_id = v_schedule.coach_id) DESC NULLS LAST, sc.coach_id
  LIMIT 1;
  IF v_primary IS NULL THEN v_primary := v_schedule.coach_id; END IF;
  IF v_primary IS NULL THEN
    SELECT cc.coach_id INTO v_primary FROM public.class_coaches cc
    WHERE cc.class_id = p_class_id AND cc.organization_id = p_org_id
    ORDER BY (cc.role = 'HEAD_COACH') DESC, cc.coach_id LIMIT 1;
  END IF;

  INSERT INTO public.class_sessions (
    organization_id, class_id, schedule_id, date, start_time, end_time, coach_id, original_coach_id, status, check_in_time
  ) VALUES (
    p_org_id, p_class_id, p_schedule_id, p_date::text, v_schedule.start_time, v_schedule.end_time,
    v_primary, v_primary, 'scheduled', NULL
  ) RETURNING * INTO v_session;

  INSERT INTO public.session_coaches (organization_id, session_id, coach_id, status, assignment_role)
  SELECT p_org_id, v_session.id, sc.coach_id, 'scheduled',
    CASE WHEN sc.role = 'ASSISTANT_COACH' THEN 'ASSISTANT_COACH' ELSE 'HEAD_COACH' END
  FROM public.schedule_coaches sc WHERE sc.organization_id = p_org_id AND sc.schedule_id = p_schedule_id;

  IF NOT FOUND AND v_schedule.coach_id IS NULL THEN
    INSERT INTO public.session_coaches (organization_id, session_id, coach_id, status, assignment_role)
    SELECT p_org_id, v_session.id, cc.coach_id, 'scheduled', cc.role
    FROM public.class_coaches cc WHERE cc.organization_id = p_org_id AND cc.class_id = p_class_id;
  END IF;

  IF v_primary IS NOT NULL THEN
    INSERT INTO public.session_coaches (organization_id, session_id, coach_id, status)
    VALUES (p_org_id, v_session.id, v_primary, 'scheduled') ON CONFLICT (session_id, coach_id) DO NOTHING;
  END IF;
  RETURN v_session;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_class_occurrence(uuid, uuid, date, uuid, uuid) FROM PUBLIC, authenticated, anon;

CREATE OR REPLACE FUNCTION public.record_coach_attendance(
  p_org_id uuid, p_class_id uuid, p_date date, p_schedule_id uuid, p_session_id uuid, p_operation text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
  v_coach uuid;
  v_session public.class_sessions;
  v_assignment public.session_coaches;
  v_now timestamptz := statement_timestamp();
  v_start timestamptz;
  v_end timestamptz;
  v_previous jsonb;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('check_in', 'check_out') THEN
    RAISE EXCEPTION 'Thao tác chấm công không hợp lệ.';
  END IF;

  SELECT m.user_id, c.id INTO v_actor, v_coach FROM public.organization_members m
  JOIN public.profiles p ON p.id = m.user_id
  JOIN public.coaches c ON c.organization_member_id = m.id AND c.organization_id = m.organization_id
  WHERE p.auth_user_id = auth.uid() AND m.organization_id = p_org_id AND m.status = 'active' AND c.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Tài khoản chưa có hồ sơ HLV đang hoạt động.'; END IF;

  v_session := public.resolve_class_occurrence(p_org_id, p_class_id, p_date, p_schedule_id, p_session_id);
  SELECT * INTO v_assignment FROM public.session_coaches
  WHERE organization_id = p_org_id AND session_id = v_session.id AND coach_id = v_coach AND removed_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    IF v_session.coach_id IS DISTINCT FROM v_coach OR EXISTS (
      SELECT 1 FROM public.session_coaches WHERE session_id = v_session.id AND coach_id = v_coach
    ) THEN
      RAISE EXCEPTION 'Bạn không được phân công vào ca này.';
    END IF;
    INSERT INTO public.session_coaches (organization_id, session_id, coach_id, status)
    VALUES (p_org_id, v_session.id, v_coach, 'scheduled') RETURNING * INTO v_assignment;
  END IF;

  IF (p_operation = 'check_in' AND v_assignment.check_in_at IS NOT NULL)
    OR (p_operation = 'check_out' AND v_assignment.check_out_at IS NOT NULL) THEN
    RETURN jsonb_build_object('session_id', v_session.id, 'check_in_at', v_assignment.check_in_at,
      'check_out_at', v_assignment.check_out_at);
  END IF;

  IF v_session.status NOT IN ('scheduled', 'checked_in') OR v_assignment.approval_status <> 'pending'
    OR v_assignment.status IN ('absent', 'excused') THEN
    RAISE EXCEPTION 'Ca dạy đã khóa chấm công.';
  END IF;
  IF v_session.start_time IS NULL OR v_session.end_time IS NULL THEN
    RAISE EXCEPTION 'Ca dạy chưa có giờ bắt đầu và kết thúc.';
  END IF;

  v_start := (p_date + v_session.start_time::time) AT TIME ZONE 'Asia/Ho_Chi_Minh';
  v_end := (p_date + v_session.end_time::time) AT TIME ZONE 'Asia/Ho_Chi_Minh';
  IF v_end < v_start THEN v_end := v_end + interval '1 day'; END IF;
  IF v_end = v_start THEN RAISE EXCEPTION 'Khung giờ ca dạy không hợp lệ.'; END IF;

  v_previous := to_jsonb(v_assignment);
  IF p_operation = 'check_in' THEN
    IF v_now < v_start - interval '30 minutes' OR v_now >= v_end THEN
      RAISE EXCEPTION 'Ngoài cửa sổ check-in. Bạn có thể gửi yêu cầu bổ sung công.';
    END IF;
    UPDATE public.session_coaches SET status = 'checked_in', check_in_at = v_now,
      late_minutes = greatest(0, floor(extract(epoch FROM (v_now - v_start)) / 60)::integer),
      revision = revision + 1
    WHERE id = v_assignment.id RETURNING * INTO v_assignment;

    -- Preserve the old payroll and student attendance workflows during transition.
    UPDATE public.class_sessions SET status = 'checked_in', check_in_time = coalesce(check_in_time, v_now)
    WHERE id = v_session.id AND status = 'scheduled';
  ELSE
    IF v_assignment.check_in_at IS NULL OR v_now < v_assignment.check_in_at THEN
      RAISE EXCEPTION 'Hãy check-in trước khi check-out.';
    END IF;
    IF v_now > v_end + interval '60 minutes' THEN
      RAISE EXCEPTION 'Ngoài cửa sổ check-out. Bạn có thể gửi yêu cầu bổ sung công.';
    END IF;
    UPDATE public.session_coaches SET check_out_at = v_now,
      early_leave_minutes = greatest(0, floor(extract(epoch FROM (v_end - v_now)) / 60)::integer),
      revision = revision + 1
    WHERE id = v_assignment.id RETURNING * INTO v_assignment;
  END IF;

  INSERT INTO public.coach_attendance_events (organization_id, assignment_id, actor_id, event_type, previous_data, event_data)
  VALUES (p_org_id, v_assignment.id, v_actor, p_operation, v_previous, to_jsonb(v_assignment));

  RETURN jsonb_build_object('session_id', v_session.id, 'check_in_at', v_assignment.check_in_at,
    'check_out_at', v_assignment.check_out_at);
END;
$$;
REVOKE ALL ON FUNCTION public.record_coach_attendance(uuid, uuid, date, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_coach_attendance(uuid, uuid, date, uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.checkin_session(
  p_organization_id uuid, p_class_id uuid, p_date text, p_schedule_id uuid DEFAULT NULL,
  p_session_id uuid DEFAULT NULL, p_coach_id uuid DEFAULT NULL
)
RETURNS json LANGUAGE sql SET search_path = '' AS $$
  SELECT coalesce(public.record_coach_attendance(p_organization_id, p_class_id, p_date::date,
    p_schedule_id, p_session_id, 'check_in'), '{}'::jsonb)::jsonb || '{"success":true}'::jsonb;
$$;
REVOKE ALL ON FUNCTION public.checkin_session(uuid, uuid, text, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.checkin_session(uuid, uuid, text, uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.change_class_occurrence(
  p_org_id uuid, p_class_id uuid, p_date date, p_schedule_id uuid, p_session_id uuid,
  p_operation text, p_replacement uuid, p_reason text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session public.class_sessions;
  v_assignment public.session_coaches;
  v_actor uuid;
  v_role text := 'HEAD_COACH';
  v_previous jsonb;
  v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_schedule') THEN
    RAISE EXCEPTION 'Bạn không có quyền quản lý lịch dạy.';
  END IF;
  IF p_operation IS NULL OR p_operation NOT IN ('cancel', 'substitute') OR v_reason IS NULL OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Hãy nhập lý do hợp lệ (tối đa 500 ký tự).';
  END IF;
  SELECT id INTO v_actor FROM public.profiles WHERE auth_user_id = auth.uid();
  v_session := public.resolve_class_occurrence(p_org_id, p_class_id, p_date, p_schedule_id, p_session_id);

  IF p_operation = 'cancel' THEN
    IF v_session.status = 'cancelled' THEN RETURN v_session.id; END IF;
    IF v_session.status NOT IN ('scheduled', 'checked_in') THEN
      RAISE EXCEPTION 'Ca đã khóa và không thể hủy.';
    END IF;
    UPDATE public.class_sessions SET status = 'cancelled', cancelled_at = statement_timestamp(),
      cancelled_by = v_actor, cancel_reason = v_reason WHERE id = v_session.id;
    RETURN v_session.id;
  END IF;

  IF v_session.status <> 'scheduled' THEN RAISE EXCEPTION 'Chỉ có thể đổi HLV trước khi ca bắt đầu chấm công.'; END IF;
  IF p_replacement = v_session.coach_id THEN RETURN v_session.id; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.coaches WHERE organization_id = p_org_id AND id = p_replacement AND status = 'active') THEN
    RAISE EXCEPTION 'HLV dạy thay phải đang hoạt động trong tổ chức.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.session_coaches WHERE organization_id = p_org_id AND session_id = v_session.id
    AND coach_id = p_replacement AND removed_at IS NULL) THEN
    RAISE EXCEPTION 'HLV này đã có phân công trong ca.';
  END IF;

  SELECT * INTO v_assignment FROM public.session_coaches
  WHERE organization_id = p_org_id AND session_id = v_session.id AND coach_id = v_session.coach_id FOR UPDATE;
  IF FOUND THEN
    v_role := v_assignment.assignment_role;
    v_previous := to_jsonb(v_assignment);
    UPDATE public.session_coaches SET removed_at = statement_timestamp(), revision = revision + 1
    WHERE id = v_assignment.id RETURNING * INTO v_assignment;
    INSERT INTO public.coach_attendance_events (organization_id, assignment_id, actor_id, event_type, reason, previous_data, event_data)
    VALUES (p_org_id, v_assignment.id, v_actor, 'substitute', v_reason, v_previous, to_jsonb(v_assignment));
  END IF;

  INSERT INTO public.session_coaches (organization_id, session_id, coach_id, assignment_role, status, is_substitute)
  VALUES (p_org_id, v_session.id, p_replacement, v_role, 'scheduled', true)
  ON CONFLICT (session_id, coach_id) DO UPDATE
    SET removed_at = NULL, assignment_role = EXCLUDED.assignment_role, is_substitute = true, revision = session_coaches.revision + 1
  RETURNING * INTO v_assignment;
  UPDATE public.class_sessions SET original_coach_id = coalesce(original_coach_id, coach_id), coach_id = p_replacement
  WHERE id = v_session.id;
  INSERT INTO public.coach_attendance_events (organization_id, assignment_id, actor_id, event_type, reason, event_data)
  VALUES (p_org_id, v_assignment.id, v_actor, 'substitute', v_reason, to_jsonb(v_assignment));
  RETURN v_session.id;
END;
$$;
REVOKE ALL ON FUNCTION public.change_class_occurrence(uuid, uuid, date, uuid, uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_class_occurrence(uuid, uuid, date, uuid, uuid, text, uuid, text) TO authenticated;

COMMIT;
