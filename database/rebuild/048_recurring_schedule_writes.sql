BEGIN;

CREATE OR REPLACE FUNCTION public.save_recurring_schedule(
  p_org_id uuid, p_schedule_id uuid, p_class_id uuid, p_venue_id uuid, p_days integer[],
  p_start time, p_end time, p_coaches uuid[], p_effective_from date, p_effective_until date, p_keep_dates boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_schedule public.schedules;
  v_class_id uuid;
  v_venue_id uuid;
  v_coaches uuid[];
  v_conflict_coaches uuid[];
  v_from date := p_effective_from;
  v_until date := p_effective_until;
  v_day integer;
  v_id uuid;
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_schedule') THEN RAISE EXCEPTION 'Bạn không có quyền quản lý lịch dạy.'; END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_start = p_end OR p_start = '24:00' OR p_end = '24:00'
    OR extract(second FROM p_start) <> 0 OR extract(second FROM p_end) <> 0 OR coalesce(cardinality(p_days), 0) = 0
    OR EXISTS (SELECT 1 FROM unnest(p_days) AS day WHERE day IS NULL OR day NOT BETWEEN 0 AND 6)
    OR (p_schedule_id IS NOT NULL AND cardinality(p_days) <> 1) THEN RAISE EXCEPTION 'Ngày hoặc giờ dạy không hợp lệ.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text, 48));

  IF p_schedule_id IS NOT NULL THEN
    SELECT * INTO v_schedule FROM public.schedules WHERE id = p_schedule_id AND organization_id = p_org_id FOR UPDATE;
    IF NOT FOUND OR v_schedule.status <> 'active' THEN RAISE EXCEPTION 'Không tìm thấy lịch đang hoạt động.'; END IF;
    IF p_keep_dates THEN v_from := v_schedule.effective_from; v_until := v_schedule.effective_until; END IF;
  END IF;
  IF v_from > v_until THEN RAISE EXCEPTION 'Khoảng ngày hiệu lực không hợp lệ.'; END IF;

  v_class_id := coalesce(p_class_id, v_schedule.class_id);
  SELECT venue_id INTO v_venue_id FROM public.venue_classes
  WHERE organization_id = p_org_id AND id = v_class_id;
  IF NOT FOUND OR v_venue_id IS NULL OR (p_venue_id IS NOT NULL AND p_venue_id <> v_venue_id) THEN
    RAISE EXCEPTION 'Lớp học và địa điểm không khớp.';
  END IF;
  IF v_class_id <> v_schedule.class_id AND EXISTS (
    SELECT 1 FROM public.class_sessions WHERE organization_id = p_org_id AND schedule_id = p_schedule_id
  ) THEN RAISE EXCEPTION 'Lịch đã có ca dạy. Hãy tạo lịch mới khi chuyển sang lớp khác.'; END IF;

  IF p_coaches IS NULL THEN
    SELECT array_agg(coach_id ORDER BY (role = 'HEAD_COACH') DESC, (coach_id = v_schedule.coach_id) DESC NULLS LAST, coach_id)
    INTO v_coaches FROM public.schedule_coaches WHERE organization_id = p_org_id AND schedule_id = p_schedule_id;
    v_coaches := coalesce(v_coaches, CASE WHEN v_schedule.coach_id IS NOT NULL THEN ARRAY[v_schedule.coach_id] END, '{}'::uuid[]);
  ELSE
    SELECT coalesce(array_agg(coach_id ORDER BY first_position), '{}'::uuid[]) INTO v_coaches FROM (
      SELECT coach_id, min(ordinality) AS first_position FROM unnest(p_coaches) WITH ORDINALITY AS c(coach_id, ordinality)
      GROUP BY coach_id
    ) coaches;
    IF (SELECT count(*) FROM public.coaches WHERE organization_id = p_org_id AND id = ANY(v_coaches) AND status = 'active')
      <> cardinality(v_coaches) THEN RAISE EXCEPTION 'Danh sách HLV phải thuộc tổ chức và đang hoạt động.'; END IF;
  END IF;
  v_conflict_coaches := v_coaches;
  IF cardinality(v_conflict_coaches) = 0 THEN
    SELECT coalesce(array_agg(coach_id), '{}'::uuid[]) INTO v_conflict_coaches FROM public.class_coaches
    WHERE organization_id = p_org_id AND class_id = v_class_id;
  END IF;

  FOR v_day IN SELECT DISTINCT unnest(p_days) LOOP
    IF EXISTS (
      SELECT 1 FROM public.schedules s
      CROSS JOIN generate_series(-1, 1) AS d(offset_days)
      CROSS JOIN LATERAL (
        SELECT greatest(v_from, s.effective_from - d.offset_days) AS first_date,
               least(v_until, s.effective_until - d.offset_days) AS last_date
      ) dates
      WHERE s.organization_id = p_org_id AND s.status = 'active' AND s.id IS DISTINCT FROM p_schedule_id
        AND s.day_of_week = (v_day + d.offset_days + 7) % 7
        AND (dates.first_date IS NULL OR dates.last_date IS NULL OR
          dates.first_date + ((v_day - extract(dow FROM dates.first_date)::integer + 7) % 7) <= dates.last_date)
        AND extract(epoch FROM p_start) < d.offset_days * 86400 + extract(epoch FROM s.end_time::time)
          + CASE WHEN s.end_time::time < s.start_time::time THEN 86400 ELSE 0 END
        AND d.offset_days * 86400 + extract(epoch FROM s.start_time::time) < extract(epoch FROM p_end)
          + CASE WHEN p_end < p_start THEN 86400 ELSE 0 END
        AND (s.venue_id = v_venue_id OR s.coach_id = ANY(v_conflict_coaches) OR EXISTS (
          SELECT 1 FROM public.schedule_coaches sc WHERE sc.organization_id = p_org_id AND sc.schedule_id = s.id AND sc.coach_id = ANY(v_conflict_coaches)
        ) OR (s.coach_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.schedule_coaches sc WHERE sc.schedule_id = s.id)
          AND EXISTS (SELECT 1 FROM public.class_coaches cc WHERE cc.organization_id = p_org_id AND cc.class_id = s.class_id AND cc.coach_id = ANY(v_conflict_coaches))))
    ) OR EXISTS (
      SELECT 1 FROM public.class_sessions cs JOIN public.venue_classes vc ON vc.id = cs.class_id AND vc.organization_id = cs.organization_id
      CROSS JOIN generate_series(-1, 1) AS d(offset_days)
      CROSS JOIN LATERAL (SELECT cs.date::date - d.offset_days AS proposed_day) dates
      WHERE cs.organization_id = p_org_id AND cs.schedule_id IS NULL AND cs.status <> 'cancelled'
        AND v_day = extract(dow FROM dates.proposed_day)::integer
        AND (v_from IS NULL OR dates.proposed_day >= v_from) AND (v_until IS NULL OR dates.proposed_day <= v_until)
        AND dates.proposed_day + p_start < cs.date::date + cs.end_time::time
          + CASE WHEN cs.end_time::time < cs.start_time::time THEN interval '1 day' ELSE interval '0' END
        AND cs.date::date + cs.start_time::time < dates.proposed_day + p_end
          + CASE WHEN p_end < p_start THEN interval '1 day' ELSE interval '0' END
        AND (vc.venue_id = v_venue_id OR cs.coach_id = ANY(v_conflict_coaches) OR EXISTS (
          SELECT 1 FROM public.session_coaches sc WHERE sc.organization_id = p_org_id AND sc.session_id = cs.id
            AND sc.removed_at IS NULL AND sc.coach_id = ANY(v_conflict_coaches)
        ))
    ) THEN RAISE EXCEPTION 'HLV hoặc địa điểm đã có lịch trùng giờ.'; END IF;

    IF p_schedule_id IS NULL THEN
      INSERT INTO public.schedules (organization_id, class_id, venue_id, coach_id, day_of_week, start_time, end_time,
        effective_from, effective_until, status)
      VALUES (p_org_id, v_class_id, v_venue_id, v_coaches[1], v_day, left(p_start::text, 5), left(p_end::text, 5),
        v_from, v_until, 'active') RETURNING id INTO v_id;
    ELSE
      UPDATE public.schedules SET class_id = v_class_id, venue_id = v_venue_id, coach_id = v_coaches[1], day_of_week = v_day,
        start_time = left(p_start::text, 5), end_time = left(p_end::text, 5), effective_from = v_from, effective_until = v_until
      WHERE id = p_schedule_id RETURNING id INTO v_id;
    END IF;

    IF p_coaches IS NOT NULL THEN
      DELETE FROM public.schedule_coaches WHERE organization_id = p_org_id AND schedule_id = v_id;
      INSERT INTO public.schedule_coaches (organization_id, schedule_id, coach_id, role)
      SELECT p_org_id, v_id, coach_id, CASE WHEN ordinality = 1 THEN 'HEAD_COACH' ELSE 'ASSISTANT_COACH' END
      FROM unnest(v_coaches) WITH ORDINALITY AS c(coach_id, ordinality);
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.save_recurring_schedule(uuid, uuid, uuid, uuid, integer[], time, time, uuid[], date, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_recurring_schedule(uuid, uuid, uuid, uuid, integer[], time, time, uuid[], date, date, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_recurring_schedule(p_org_id uuid, p_schedule_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_schedule') THEN RAISE EXCEPTION 'Bạn không có quyền quản lý lịch dạy.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text, 48));
  UPDATE public.schedules SET status = 'inactive' WHERE organization_id = p_org_id AND id = p_schedule_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy lịch dạy.'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.archive_recurring_schedule(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_recurring_schedule(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "Admin can do all on schedules" ON public.schedules;
DROP POLICY IF EXISTS "Admin can do all on schedule_coaches" ON public.schedule_coaches;

COMMIT;
