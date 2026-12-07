BEGIN;

ALTER TABLE public.class_sessions
  ADD COLUMN IF NOT EXISTS creation_request_id uuid,
  ADD COLUMN IF NOT EXISTS rescheduled_from_id uuid REFERENCES public.class_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS change_reason text;
CREATE UNIQUE INDEX IF NOT EXISTS class_sessions_creation_request_idx
  ON public.class_sessions (organization_id, creation_request_id) WHERE creation_request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.create_extra_class_occurrence(
  p_org_id uuid, p_class_id uuid, p_date date, p_start time, p_end time, p_coaches uuid[],
  p_request_id uuid, p_reason text, p_previous_date date, p_previous_schedule uuid, p_previous_session uuid
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_origin public.class_sessions;
  v_org_venue uuid;
  v_coaches uuid[];
  v_start timestamp;
  v_end timestamp;
  v_actor uuid;
  v_new_session uuid;
  v_month text;
  v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_schedule') THEN RAISE EXCEPTION 'Bạn không có quyền quản lý lịch dạy.'; END IF;
  IF p_request_id IS NULL OR p_date IS NULL OR p_start IS NULL OR p_end IS NULL OR p_start = p_end
    OR p_start = '24:00' OR p_end = '24:00' OR v_reason IS NULL OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Ngày, giờ hoặc lý do ca phát sinh không hợp lệ.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text, 48));
  FOR v_month IN SELECT DISTINCT left(d::text, 7) FROM unnest(ARRAY[p_date, p_previous_date]) AS d WHERE d IS NOT NULL ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || v_month, 49));
  END LOOP;
  SELECT id INTO v_new_session FROM public.class_sessions WHERE organization_id = p_org_id AND creation_request_id = p_request_id;
  IF FOUND THEN RETURN v_new_session; END IF;

  SELECT venue_id INTO v_org_venue FROM public.venue_classes WHERE id = p_class_id AND organization_id = p_org_id AND status = 'active';
  IF NOT FOUND OR v_org_venue IS NULL THEN RAISE EXCEPTION 'Lớp học phải đang hoạt động và có địa điểm.'; END IF;
  IF p_previous_date IS NOT NULL THEN
    v_origin := public.resolve_class_occurrence(p_org_id, p_class_id, p_previous_date, p_previous_schedule, p_previous_session);
    IF v_origin.status <> 'scheduled' THEN RAISE EXCEPTION 'Chỉ đổi giờ trước khi ca bắt đầu chấm công.'; END IF;
  END IF;

  SELECT array_agg(coach_id ORDER BY first_position) INTO v_coaches FROM (
    SELECT coach_id, min(ordinality) AS first_position FROM unnest(p_coaches) WITH ORDINALITY AS c(coach_id, ordinality) GROUP BY coach_id
  ) coaches;
  IF coalesce(cardinality(v_coaches), 0) = 0 OR (SELECT count(*) FROM public.coaches WHERE organization_id = p_org_id
    AND id = ANY(v_coaches) AND status = 'active') <> cardinality(v_coaches) THEN RAISE EXCEPTION 'Hãy chọn HLV đang hoạt động trong tổ chức.'; END IF;

  v_start := p_date + p_start;
  v_end := p_date + p_end + CASE WHEN p_end < p_start THEN interval '1 day' ELSE interval '0' END;
  IF EXISTS (
    SELECT 1 FROM public.class_sessions cs JOIN public.venue_classes vc ON vc.id = cs.class_id AND vc.organization_id = cs.organization_id
    WHERE cs.organization_id = p_org_id AND cs.id IS DISTINCT FROM v_origin.id AND cs.status <> 'cancelled'
      AND cs.date BETWEEN (p_date - 1)::text AND (p_date + 1)::text
      AND cs.date::date + cs.start_time::time < v_end
      AND cs.date::date + cs.end_time::time + CASE WHEN cs.end_time::time < cs.start_time::time THEN interval '1 day' ELSE interval '0' END > v_start
      AND (vc.venue_id = v_org_venue OR cs.coach_id = ANY(v_coaches) OR EXISTS (
        SELECT 1 FROM public.session_coaches sc WHERE sc.session_id = cs.id AND sc.organization_id = p_org_id
          AND sc.removed_at IS NULL AND sc.coach_id = ANY(v_coaches)
      ))
  ) OR EXISTS (
    SELECT 1 FROM public.schedules s CROSS JOIN generate_series(-1, 1) AS days(offset_days)
    WHERE s.organization_id = p_org_id AND s.status = 'active'
      AND s.day_of_week = extract(dow FROM p_date + days.offset_days)::integer
      AND (s.effective_from IS NULL OR s.effective_from <= p_date + days.offset_days)
      AND (s.effective_until IS NULL OR s.effective_until >= p_date + days.offset_days)
      AND NOT EXISTS (SELECT 1 FROM public.class_sessions cs WHERE cs.organization_id = p_org_id AND cs.schedule_id = s.id
        AND cs.date = (p_date + days.offset_days)::text)
      AND p_date + days.offset_days + s.start_time::time < v_end
      AND p_date + days.offset_days + s.end_time::time + CASE WHEN s.end_time::time < s.start_time::time THEN interval '1 day' ELSE interval '0' END > v_start
      AND (s.venue_id = v_org_venue OR s.coach_id = ANY(v_coaches) OR EXISTS (
        SELECT 1 FROM public.schedule_coaches sc WHERE sc.schedule_id = s.id AND sc.organization_id = p_org_id AND sc.coach_id = ANY(v_coaches)
      ) OR (s.coach_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.schedule_coaches sc WHERE sc.schedule_id = s.id)
        AND EXISTS (SELECT 1 FROM public.class_coaches cc WHERE cc.class_id = s.class_id AND cc.organization_id = p_org_id AND cc.coach_id = ANY(v_coaches))))
  ) THEN RAISE EXCEPTION 'HLV hoặc địa điểm đã có ca dạy trùng giờ.'; END IF;

  SELECT id INTO v_actor FROM public.profiles WHERE auth_user_id = auth.uid();
  IF v_origin.id IS NOT NULL THEN
    UPDATE public.class_sessions SET status = 'cancelled', cancelled_at = statement_timestamp(), cancelled_by = v_actor, cancel_reason = v_reason
    WHERE id = v_origin.id;
  END IF;
  INSERT INTO public.class_sessions (organization_id, class_id, coach_id, original_coach_id, date, start_time, end_time, status,
    check_in_time, creation_request_id, rescheduled_from_id, change_reason)
  VALUES (p_org_id, p_class_id, v_coaches[1], coalesce(v_origin.coach_id, v_coaches[1]), p_date::text,
    left(p_start::text, 5), left(p_end::text, 5), 'scheduled', NULL, p_request_id, v_origin.id, v_reason) RETURNING id INTO v_new_session;
  INSERT INTO public.session_coaches (organization_id, session_id, coach_id, assignment_role, status)
  SELECT p_org_id, v_new_session, coach_id, CASE WHEN ordinality = 1 THEN 'HEAD_COACH' ELSE 'ASSISTANT_COACH' END, 'scheduled'
  FROM unnest(v_coaches) WITH ORDINALITY AS c(coach_id, ordinality);
  RETURN v_new_session;
END;
$$;
REVOKE ALL ON FUNCTION public.create_extra_class_occurrence(uuid, uuid, date, time, time, uuid[], uuid, text, date, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_extra_class_occurrence(uuid, uuid, date, time, time, uuid[], uuid, text, date, uuid, uuid) TO authenticated;

COMMIT;
