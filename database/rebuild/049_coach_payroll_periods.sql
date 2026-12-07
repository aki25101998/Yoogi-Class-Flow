BEGIN;

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS payroll_cutover_month text;
ALTER TABLE public.salary_adjustments
  ADD COLUMN IF NOT EXISTS source_payroll_period_id uuid REFERENCES public.payroll_periods(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS salary_adjustments_request_idx
  ON public.salary_adjustments (organization_id, request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payroll_periods_org_id_key ON public.payroll_periods(organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS payroll_payments_org_id_key ON public.payroll_payments(organization_id, id);

CREATE TABLE IF NOT EXISTS public.coach_payroll_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  period_id uuid NOT NULL,
  coach_id uuid NOT NULL,
  assignment_id uuid,
  adjustment_id uuid REFERENCES public.salary_adjustments(id),
  kind text NOT NULL CHECK (kind IN ('SESSION', 'MONTHLY', 'ADJUSTMENT')),
  label text NOT NULL,
  amount numeric(16, 0) NOT NULL,
  snapshot jsonb NOT NULL,
  assignment_revision integer,
  attendance_revision integer,
  CHECK (
    (kind = 'SESSION' AND assignment_id IS NOT NULL AND adjustment_id IS NULL AND amount >= 0)
    OR (kind = 'MONTHLY' AND assignment_id IS NULL AND adjustment_id IS NULL AND amount >= 0)
    OR (kind = 'ADJUSTMENT' AND assignment_id IS NULL AND adjustment_id IS NOT NULL)
  ),
  UNIQUE (period_id, assignment_id),
  UNIQUE (adjustment_id),
  FOREIGN KEY (organization_id, period_id) REFERENCES public.payroll_periods(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, assignment_id) REFERENCES public.session_coaches(organization_id, id),
  FOREIGN KEY (organization_id, coach_id) REFERENCES public.coaches(organization_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS coach_payroll_lines_monthly_unique ON public.coach_payroll_lines(period_id, coach_id) WHERE kind = 'MONTHLY';
CREATE INDEX IF NOT EXISTS coach_payroll_lines_coach ON public.coach_payroll_lines(organization_id, coach_id, period_id);

CREATE TABLE IF NOT EXISTS public.coach_payroll_disbursements (
  organization_id uuid NOT NULL,
  period_id uuid NOT NULL,
  coach_id uuid NOT NULL,
  payment_id uuid UNIQUE,
  amount numeric(16, 0) NOT NULL CHECK (amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period_id, coach_id),
  FOREIGN KEY (organization_id, period_id) REFERENCES public.payroll_periods(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, payment_id) REFERENCES public.payroll_payments(organization_id, id),
  FOREIGN KEY (organization_id, coach_id) REFERENCES public.coaches(organization_id, id),
  CHECK ((amount = 0) = (payment_id IS NULL))
);

ALTER TABLE public.coach_payroll_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_payroll_disbursements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin can do all on payroll_periods" ON public.payroll_periods;
DROP POLICY IF EXISTS "Coaches can view payroll_periods in their org" ON public.payroll_periods;
DROP POLICY IF EXISTS "Read managed payroll periods" ON public.payroll_periods;
CREATE POLICY "Read managed payroll periods" ON public.payroll_periods FOR SELECT TO authenticated
USING (public.has_workspace_permission(organization_id, 'view_payroll')
  OR public.has_workspace_permission(organization_id, 'manage_payroll') OR public.has_workspace_permission(organization_id, 'pay_payroll'));
DROP POLICY IF EXISTS "Read approved own or managed payroll lines" ON public.coach_payroll_lines;
CREATE POLICY "Read approved own or managed payroll lines" ON public.coach_payroll_lines FOR SELECT TO authenticated
USING (public.has_workspace_permission(organization_id, 'view_payroll')
  OR public.has_workspace_permission(organization_id, 'manage_payroll') OR public.has_workspace_permission(organization_id, 'pay_payroll'));
DROP POLICY IF EXISTS "Read own or managed disbursements" ON public.coach_payroll_disbursements;
CREATE POLICY "Read own or managed disbursements" ON public.coach_payroll_disbursements FOR SELECT TO authenticated
USING (coach_id IN (SELECT public.get_my_coach_id()) OR public.has_workspace_permission(organization_id, 'view_payroll')
  OR public.has_workspace_permission(organization_id, 'manage_payroll') OR public.has_workspace_permission(organization_id, 'pay_payroll'));
GRANT SELECT ON public.coach_payroll_lines, public.coach_payroll_disbursements TO authenticated;

CREATE OR REPLACE FUNCTION public.read_my_coach_payroll(p_org_id uuid)
RETURNS TABLE (id uuid, month text, label text, amount numeric, paid boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT l.id, p.month, l.label, l.amount, d.coach_id IS NOT NULL
  FROM public.coach_payroll_lines l
  JOIN public.payroll_periods p ON p.id = l.period_id AND p.organization_id = l.organization_id
  LEFT JOIN public.coach_payroll_disbursements d ON d.period_id = l.period_id AND d.coach_id = l.coach_id
  WHERE l.organization_id = p_org_id AND l.coach_id IN (SELECT public.get_my_coach_id()) AND p.status IN ('approved', 'paid')
  ORDER BY p.month DESC, l.kind, l.label;
$$;
REVOKE ALL ON FUNCTION public.read_my_coach_payroll(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_my_coach_payroll(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.store_coach_payroll_draft(p_org_id uuid, p_month text, p_actor_id uuid, p_lines jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_period public.payroll_periods;
  v_cutover text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organization_members
    WHERE organization_id = p_org_id AND user_id = p_actor_id AND status = 'active'
      AND (role IN ('owner', 'admin') OR permissions ? 'manage_payroll')) THEN RAISE EXCEPTION 'Bạn không có quyền tính lương.'; END IF;
  IF p_month IS NULL OR p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Kỳ lương không hợp lệ.';
  END IF;
  SELECT payroll_cutover_month INTO v_cutover FROM public.organizations WHERE id = p_org_id;
  IF v_cutover IS NULL OR p_month < v_cutover THEN RAISE EXCEPTION 'Workspace chưa dùng kỳ lương HLV cho tháng này.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || p_month, 49));

  INSERT INTO public.payroll_periods (organization_id, month, opened_by) VALUES (p_org_id, p_month, p_actor_id)
  ON CONFLICT (organization_id, month) DO NOTHING;
  SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id = p_org_id AND month = p_month FOR UPDATE;
  IF v_period.status IN ('approved', 'paid') THEN RAISE EXCEPTION 'Kỳ lương đã chốt.'; END IF;

  DELETE FROM public.coach_payroll_lines WHERE organization_id = p_org_id AND period_id = v_period.id;
  INSERT INTO public.coach_payroll_lines (organization_id, period_id, coach_id, assignment_id, adjustment_id, kind,
    label, amount, snapshot, assignment_revision, attendance_revision)
  SELECT p_org_id, v_period.id, l.coach_id, l.assignment_id, l.adjustment_id, l.kind, l.label,
    l.amount, l.snapshot, l.assignment_revision, l.attendance_revision
  FROM jsonb_to_recordset(p_lines) AS l(coach_id uuid, assignment_id uuid, adjustment_id uuid, kind text,
    label text, amount numeric, snapshot jsonb, assignment_revision integer, attendance_revision integer);

  UPDATE public.payroll_periods p SET status = 'calculated', calculated_at = now(), updated_at = now(),
    total_amount = (SELECT coalesce(sum(amount), 0) FROM public.coach_payroll_lines WHERE period_id = p.id),
    coach_count = (SELECT count(DISTINCT coach_id) FROM public.coach_payroll_lines WHERE period_id = p.id),
    session_count = (SELECT count(*) FROM public.coach_payroll_lines WHERE period_id = p.id AND kind = 'SESSION')
  WHERE p.id = v_period.id;
  RETURN v_period.id;
END;
$$;
REVOKE ALL ON FUNCTION public.store_coach_payroll_draft(uuid, text, uuid, jsonb) FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.store_coach_payroll_draft(uuid, text, uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.close_coach_payroll_period(p_org_id uuid, p_month text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_period public.payroll_periods;
  v_actor uuid;
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_payroll') THEN RAISE EXCEPTION 'Bạn không có quyền chốt kỳ.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || p_month, 49));
  SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id = p_org_id AND month = p_month FOR UPDATE;
  IF NOT FOUND OR v_period.status <> 'calculated' THEN RAISE EXCEPTION 'Hãy lập nháp kỳ lương trước khi chốt.'; END IF;
  PERFORM id FROM public.class_sessions WHERE organization_id = p_org_id AND left(date, 7) = p_month ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.schedules s
    CROSS JOIN generate_series((p_month || '-01')::date::timestamp,
      (p_month || '-01')::date::timestamp + interval '1 month' - interval '1 day', interval '1 day') planned(day)
    WHERE s.organization_id = p_org_id AND s.status = 'active' AND s.class_id IS NOT NULL
      AND s.day_of_week = extract(dow FROM planned.day)::integer
      AND planned.day::date >= coalesce(s.effective_from, (s.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, planned.day::date)
      AND planned.day::date <= coalesce(s.effective_until, planned.day::date)
      AND (s.coach_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.schedule_coaches sc WHERE sc.organization_id = p_org_id AND sc.schedule_id = s.id)
        OR EXISTS (SELECT 1 FROM public.class_coaches cc WHERE cc.organization_id = p_org_id AND cc.class_id = s.class_id))
      AND NOT EXISTS (SELECT 1 FROM public.class_sessions cs WHERE cs.organization_id = p_org_id AND cs.schedule_id = s.id AND cs.date = planned.day::date::text)
  ) THEN RAISE EXCEPTION 'Còn ca theo lịch chưa được mở hoặc hủy. Hãy rà soát công trước khi chốt.'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.session_coaches sc JOIN public.class_sessions cs ON cs.id = sc.session_id AND cs.organization_id = sc.organization_id
    WHERE sc.organization_id = p_org_id AND left(cs.date, 7) = p_month AND cs.status <> 'cancelled'
      AND sc.removed_at IS NULL AND sc.approval_status = 'pending'
  ) THEN RAISE EXCEPTION 'Còn công chưa được kết luận trong kỳ.'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.session_coaches sc JOIN public.class_sessions cs ON cs.id = sc.session_id AND cs.organization_id = sc.organization_id
    WHERE sc.organization_id = p_org_id AND left(cs.date, 7) = p_month AND cs.status = 'checked_in'
      AND sc.removed_at IS NULL AND sc.approval_status = 'approved' AND sc.status = 'checked_in'
      AND NOT EXISTS (SELECT 1 FROM public.coach_payroll_lines l WHERE l.period_id = v_period.id AND l.assignment_id = sc.id
        AND l.coach_id = sc.coach_id AND l.assignment_revision = sc.revision AND l.attendance_revision = cs.attendance_revision)
  ) OR EXISTS (
    SELECT 1 FROM public.coach_payroll_lines l JOIN public.session_coaches sc ON sc.id = l.assignment_id
    JOIN public.class_sessions cs ON cs.id = sc.session_id
    WHERE l.period_id = v_period.id AND (cs.status <> 'checked_in' OR left(cs.date, 7) <> p_month OR sc.removed_at IS NOT NULL
      OR sc.approval_status <> 'approved' OR sc.status <> 'checked_in' OR l.coach_id <> sc.coach_id
      OR l.assignment_revision IS DISTINCT FROM sc.revision OR l.attendance_revision IS DISTINCT FROM cs.attendance_revision)
  ) THEN RAISE EXCEPTION 'Dữ liệu công hoặc điểm danh đã thay đổi. Hãy tính lại bản nháp.'; END IF;
  PERFORM id FROM public.salary_adjustments WHERE organization_id = p_org_id AND status = 'approved'
    AND (payroll_period_id = v_period.id OR (payroll_period_id IS NULL AND to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') = p_month))
    ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.coach_payroll_lines l JOIN public.salary_adjustments a ON a.id = l.adjustment_id
    WHERE l.period_id = v_period.id AND (a.organization_id <> p_org_id OR a.coach_id <> l.coach_id OR a.status <> 'approved'
      OR (a.payroll_period_id IS NOT NULL AND a.payroll_period_id <> v_period.id)
      OR l.amount <> round(CASE WHEN a.adjustment_type = 'DEDUCTION' THEN -abs(a.amount) ELSE a.amount END)
      OR l.label <> a.reason)
  ) OR EXISTS (
    SELECT 1 FROM public.salary_adjustments a WHERE a.organization_id = p_org_id AND a.status = 'approved'
      AND (a.payroll_period_id = v_period.id OR (a.payroll_period_id IS NULL AND to_char(a.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') = p_month))
      AND NOT EXISTS (SELECT 1 FROM public.coach_payroll_lines l WHERE l.period_id = v_period.id AND l.adjustment_id = a.id)
  ) THEN RAISE EXCEPTION 'Khoản điều chỉnh đã thay đổi. Hãy tính lại bản nháp.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.coach_payroll_lines WHERE period_id = v_period.id) THEN RAISE EXCEPTION 'Kỳ lương chưa có khoản nào.'; END IF;
  IF EXISTS (SELECT 1 FROM public.coach_payroll_lines WHERE period_id = v_period.id GROUP BY coach_id HAVING sum(amount) < 0) THEN
    RAISE EXCEPTION 'Có HLV có tổng lương âm. Hãy đối soát các khoản điều chỉnh.';
  END IF;
  SELECT id INTO v_actor FROM public.profiles WHERE auth_user_id = auth.uid();
  UPDATE public.payroll_periods SET status = 'approved', approved_at = now(), approved_by = v_actor, updated_at = now() WHERE id = v_period.id;
  INSERT INTO public.salary_audit_logs (organization_id, action, target_type, target_id, actor_id, new_value)
  VALUES (p_org_id, 'APPROVE_PAYROLL', 'payroll_period', v_period.id, v_actor, jsonb_build_object('amount', v_period.total_amount));
  RETURN v_period.id;
END;
$$;
REVOKE ALL ON FUNCTION public.close_coach_payroll_period(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_coach_payroll_period(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.disburse_coach_payroll(p_org_id uuid, p_month text, p_coach_id uuid, p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_period public.payroll_periods;
  v_receipt public.coach_payroll_disbursements;
  v_total numeric;
  v_payment uuid;
  v_transaction uuid;
  v_actor uuid;
  v_reference text := nullif(btrim(p_reference), '');
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'pay_payroll') THEN RAISE EXCEPTION 'Bạn không có quyền ghi nhận thanh toán.'; END IF;
  SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id = p_org_id AND month = p_month FOR UPDATE;
  IF NOT FOUND OR v_period.status NOT IN ('approved', 'paid') THEN RAISE EXCEPTION 'Kỳ lương chưa chốt.'; END IF;
  SELECT * INTO v_receipt FROM public.coach_payroll_disbursements WHERE period_id = v_period.id AND coach_id = p_coach_id;
  IF FOUND THEN RETURN to_jsonb(v_receipt); END IF;

  SELECT sum(amount) INTO v_total FROM public.coach_payroll_lines WHERE period_id = v_period.id AND coach_id = p_coach_id;
  IF v_total IS NULL OR v_total < 0 THEN RAISE EXCEPTION 'Phiếu lương không có số tiền hợp lệ.'; END IF;
  IF (v_total > 0 AND v_reference IS NULL) OR length(v_reference) > 150 THEN RAISE EXCEPTION 'Hãy nhập mã chứng từ hợp lệ.'; END IF;
  SELECT id INTO v_actor FROM public.profiles WHERE auth_user_id = auth.uid();

  IF v_total > 0 THEN
    INSERT INTO public.finance_transactions (organization_id, type, category, amount, date, description, source_type)
    VALUES (p_org_id, 'expense', 'payroll', v_total, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text,
      'Chi lương HLV kỳ ' || p_month || ' · ' || v_reference, 'PAYROLL_PAYMENT') RETURNING id INTO v_transaction;
    INSERT INTO public.payroll_payments (organization_id, coach_id, amount, finance_transaction_id, created_by)
    VALUES (p_org_id, p_coach_id, v_total, v_transaction, v_actor) RETURNING id INTO v_payment;
    UPDATE public.finance_transactions SET reference_id = v_payment, source_id = v_payment WHERE id = v_transaction;
  END IF;

  INSERT INTO public.coach_payroll_disbursements (organization_id, period_id, coach_id, payment_id, amount)
  VALUES (p_org_id, v_period.id, p_coach_id, v_payment, v_total) RETURNING * INTO v_receipt;
  UPDATE public.salary_adjustments a SET status = 'paid', payroll_period_id = v_period.id
  FROM public.coach_payroll_lines l WHERE l.period_id = v_period.id AND l.coach_id = p_coach_id AND a.id = l.adjustment_id
    AND a.organization_id = p_org_id;
  IF NOT EXISTS (
    SELECT 1 FROM public.coach_payroll_lines l WHERE l.period_id = v_period.id
      AND NOT EXISTS (SELECT 1 FROM public.coach_payroll_disbursements d WHERE d.period_id = v_period.id AND d.coach_id = l.coach_id)
  ) THEN
    UPDATE public.payroll_periods SET status = 'paid', paid_at = now(), paid_by = v_actor, updated_at = now() WHERE id = v_period.id;
  END IF;
  INSERT INTO public.salary_audit_logs (organization_id, action, target_type, target_id, actor_id, new_value, reason)
  VALUES (p_org_id, 'PAY_PAYROLL', 'payroll_period', v_period.id, v_actor, to_jsonb(v_receipt), v_reference);
  RETURN to_jsonb(v_receipt);
END;
$$;
REVOKE ALL ON FUNCTION public.disburse_coach_payroll(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disburse_coach_payroll(uuid, text, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_coach_payroll_session()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cutover text;
BEGIN
  SELECT payroll_cutover_month INTO v_cutover FROM public.organizations WHERE id = NEW.organization_id;
  IF v_cutover IS NULL OR left(NEW.date, 7) < v_cutover THEN RETURN NEW; END IF;
  IF NEW.status IN ('approved', 'rejected', 'paid') THEN
    RAISE EXCEPTION 'Ca này dùng kỳ lương HLV. Hãy xử lý trong kỳ lương.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payroll_periods p WHERE p.organization_id = NEW.organization_id
    AND p.month = left(NEW.date, 7) AND p.status IN ('approved', 'paid')) THEN RAISE EXCEPTION 'Kỳ lương đã khóa ca dạy.'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_coach_payroll_session ON public.class_sessions;
CREATE TRIGGER guard_coach_payroll_session BEFORE INSERT OR UPDATE OF status, coach_id, attendance_revision ON public.class_sessions
FOR EACH ROW EXECUTE FUNCTION public.guard_coach_payroll_session();

CREATE OR REPLACE FUNCTION public.guard_coach_payroll_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.class_sessions cs JOIN public.payroll_periods p
    ON p.organization_id = cs.organization_id AND p.month = left(cs.date, 7)
    WHERE cs.id = NEW.session_id AND cs.organization_id = NEW.organization_id AND p.status IN ('approved', 'paid')) THEN
    RAISE EXCEPTION 'Kỳ lương đã khóa công HLV.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_coach_payroll_assignment ON public.session_coaches;
CREATE TRIGGER guard_coach_payroll_assignment BEFORE INSERT OR UPDATE ON public.session_coaches
FOR EACH ROW EXECUTE FUNCTION public.guard_coach_payroll_assignment();

-- Teaching metadata remains available through existing row policies. Salary fields
-- are read through a separate projection with its own permission check.
REVOKE SELECT ON public.class_sessions FROM PUBLIC, authenticated, anon;
GRANT SELECT (id, organization_id, coach_id, class_id, date, check_in_time, check_in_by, status, created_at,
  schedule_id, start_time, end_time, original_coach_id, cancelled_at, cancelled_by, cancel_reason, attendance_revision)
ON public.class_sessions TO authenticated;

CREATE OR REPLACE FUNCTION public.read_legacy_salary_sessions(p_org_id uuid, p_coach_id uuid DEFAULT NULL, p_month text DEFAULT NULL)
RETURNS TABLE (id uuid, coach_id uuid, class_id uuid, date text, status text, calculated_salary numeric,
  salary_config_snapshot jsonb, start_time text, end_time text, venue_classes jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT cs.id, cs.coach_id, cs.class_id, cs.date, cs.status, cs.calculated_salary, cs.salary_config_snapshot,
    cs.start_time, cs.end_time, jsonb_build_object('name', vc.name, 'venue_id', vc.venue_id, 'venues', jsonb_build_object('name', v.name))
  FROM public.class_sessions cs
  JOIN public.organizations o ON o.id = cs.organization_id
  LEFT JOIN public.venue_classes vc ON vc.id = cs.class_id AND vc.organization_id = cs.organization_id
  LEFT JOIN public.venues v ON v.id = vc.venue_id AND v.organization_id = cs.organization_id
  WHERE cs.organization_id = p_org_id AND (p_coach_id IS NULL OR cs.coach_id = p_coach_id)
    AND (p_month IS NULL OR left(cs.date, 7) = p_month)
    AND (o.payroll_cutover_month IS NULL OR left(cs.date, 7) < o.payroll_cutover_month)
    AND (public.has_workspace_permission(p_org_id, 'view_payroll') OR public.has_workspace_permission(p_org_id, 'manage_payroll')
      OR public.has_workspace_permission(p_org_id, 'pay_payroll') OR cs.coach_id IN (SELECT public.get_my_coach_id()))
  ORDER BY cs.date DESC, cs.id;
$$;
REVOKE ALL ON FUNCTION public.read_legacy_salary_sessions(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_legacy_salary_sessions(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.activate_coach_payroll(p_org_id uuid, p_month text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cutover text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organization_members m JOIN public.profiles p ON p.id = m.user_id
    WHERE m.organization_id = p_org_id AND m.status = 'active' AND m.role = 'owner' AND p.auth_user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Chỉ chủ tổ chức được bật kỳ lương HLV.';
  END IF;
  IF p_month IS NULL OR p_month !~ '^20\d{2}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Tháng áp dụng không hợp lệ.'; END IF;
  SELECT payroll_cutover_month INTO v_cutover FROM public.organizations WHERE id = p_org_id FOR NO KEY UPDATE;
  IF v_cutover = p_month THEN RETURN; END IF;
  IF v_cutover IS NOT NULL THEN RAISE EXCEPTION 'Workspace đã có tháng chuyển đổi.'; END IF;
  PERFORM id FROM public.class_sessions WHERE organization_id = p_org_id AND left(date, 7) >= p_month ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.class_sessions WHERE organization_id = p_org_id AND left(date, 7) >= p_month AND status IN ('approved', 'paid', 'rejected')) THEN
    RAISE EXCEPTION 'Tháng này hoặc tháng sau đã có lương xử lý theo luồng cũ. Hãy chọn kỳ mở tiếp theo.';
  END IF;
  UPDATE public.organizations SET payroll_cutover_month = p_month WHERE id = p_org_id;
END;
$$;
REVOKE ALL ON FUNCTION public.activate_coach_payroll(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_coach_payroll(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_period_salary_adjustment(
  p_org_id uuid, p_month text, p_coach_id uuid, p_kind text, p_amount numeric, p_reason text, p_source_month text, p_request_id uuid
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_reason text := nullif(btrim(p_reason), '');
  v_cutover text;
  v_actor uuid;
  v_adjustment uuid;
  v_source uuid;
  v_period public.payroll_periods;
BEGIN
  IF NOT public.has_workspace_permission(p_org_id, 'manage_payroll') THEN RAISE EXCEPTION 'Bạn không có quyền điều chỉnh lương.'; END IF;
  IF p_month IS NULL OR p_month !~ '^20\d{2}-(0[1-9]|1[0-2])$' OR p_request_id IS NULL
    OR p_kind IS NULL OR p_kind NOT IN ('BONUS', 'ALLOWANCE', 'DEDUCTION', 'CORRECTION')
    OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 999999999999 OR p_amount <> round(p_amount)
    OR v_reason IS NULL OR length(v_reason) > 500 THEN RAISE EXCEPTION 'Số tiền hoặc lý do điều chỉnh không hợp lệ.'; END IF;
  SELECT payroll_cutover_month INTO v_cutover FROM public.organizations WHERE id = p_org_id;
  IF v_cutover IS NULL OR p_month < v_cutover THEN RAISE EXCEPTION 'Kỳ nhận điều chỉnh chưa dùng luồng lương mới.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || p_month, 49));

  SELECT id INTO v_adjustment FROM public.salary_adjustments WHERE organization_id = p_org_id AND request_id = p_request_id;
  IF FOUND THEN RETURN v_adjustment; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.coaches WHERE id = p_coach_id AND organization_id = p_org_id) THEN
    RAISE EXCEPTION 'HLV không thuộc tổ chức này.';
  END IF;
  IF p_source_month IS NOT NULL THEN
    SELECT p.id INTO v_source FROM public.payroll_periods p
    WHERE p.organization_id = p_org_id AND p.month = p_source_month AND p.month < p_month AND p.status IN ('approved', 'paid')
      AND EXISTS (SELECT 1 FROM public.coach_payroll_lines l WHERE l.period_id = p.id AND l.coach_id = p_coach_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu gốc đã chốt cho HLV này.'; END IF;
  END IF;

  SELECT id INTO v_actor FROM public.profiles WHERE auth_user_id = auth.uid();
  INSERT INTO public.payroll_periods (organization_id, month, opened_by) VALUES (p_org_id, p_month, v_actor)
  ON CONFLICT (organization_id, month) DO NOTHING;
  SELECT * INTO v_period FROM public.payroll_periods WHERE organization_id = p_org_id AND month = p_month FOR UPDATE;
  IF v_period.status IN ('approved', 'paid') THEN RAISE EXCEPTION 'Hãy ghi điều chỉnh vào một kỳ đang mở.'; END IF;
  INSERT INTO public.salary_adjustments (organization_id, coach_id, payroll_period_id, source_payroll_period_id, request_id,
    adjustment_type, amount, reason, status, approved_by, approved_at, created_by)
  VALUES (p_org_id, p_coach_id, v_period.id, v_source, p_request_id, p_kind, p_amount, v_reason, 'approved', v_actor, now(), v_actor)
  RETURNING id INTO v_adjustment;
  INSERT INTO public.salary_audit_logs (organization_id, action, target_type, target_id, actor_id, reason, new_value)
  VALUES (p_org_id, 'CREATE_ADJUSTMENT', 'salary_adjustment', v_adjustment, v_actor, v_reason,
    jsonb_build_object('source_period', v_source, 'period', v_period.id, 'amount', p_amount, 'kind', p_kind));
  RETURN v_adjustment;
END;
$$;
REVOKE ALL ON FUNCTION public.create_period_salary_adjustment(uuid, text, uuid, text, numeric, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_period_salary_adjustment(uuid, text, uuid, text, numeric, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reconcile_coach_payroll(p_org_id uuid, p_period_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT (public.has_workspace_permission(p_org_id, 'view_payroll') OR public.has_workspace_permission(p_org_id, 'manage_payroll')
    OR public.has_workspace_permission(p_org_id, 'pay_payroll')) THEN RAISE EXCEPTION 'Bạn không có quyền đối soát kỳ lương.'; END IF;
  SELECT jsonb_build_object('recorded', coalesce(sum(d.amount), 0), 'ledger', coalesce(sum(f.amount), 0),
    'discrepancies', count(*) FILTER (WHERE d.amount > 0 AND (
      p.id IS NULL OR f.id IS NULL OR d.amount <> p.amount OR d.amount <> f.amount OR f.source_id IS DISTINCT FROM p.id
    ))) INTO v_result
  FROM public.coach_payroll_disbursements d
  LEFT JOIN public.payroll_payments p ON p.id = d.payment_id AND p.organization_id = d.organization_id
  LEFT JOIN public.finance_transactions f ON f.id = p.finance_transaction_id AND f.organization_id = d.organization_id
  WHERE d.organization_id = p_org_id AND d.period_id = p_period_id;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_coach_payroll(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_coach_payroll(uuid, uuid) TO authenticated;

DO $$ BEGIN
  IF to_regprocedure('public.reset_organization_data_before_coach_payroll(uuid)') IS NULL THEN
    ALTER FUNCTION public.reset_organization_data(uuid) RENAME TO reset_organization_data_before_coach_payroll;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.reset_organization_data_before_coach_payroll(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reset_organization_data(p_target_org_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (public.is_org_admin(p_target_org_id) OR public.is_platform_founder()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Chỉ Quản trị viên hoặc Chủ sở hữu được xóa dữ liệu tổ chức.');
  END IF;
  PERFORM set_config('app.disable_audit', 'true', true);
  DELETE FROM public.coach_payroll_disbursements WHERE organization_id = p_target_org_id;
  DELETE FROM public.coach_payroll_lines WHERE organization_id = p_target_org_id;
  RETURN public.reset_organization_data_before_coach_payroll(p_target_org_id);
END;
$$;
REVOKE ALL ON FUNCTION public.reset_organization_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_organization_data(uuid) TO authenticated, service_role;

COMMIT;
