-- 054_assistant_full_management.sql
-- Migration: Full AI Assistant foundation
--   1. public.is_active_org_member(p_org_id uuid) helper (active member + non-suspended org)
--   2. Expands class_assistant_chat RLS so active members (incl. coaches) manage only their own chat history
--   3. Creates client write-blocked assistant_request_runs + 2 service_role-only idempotency RPCs
--   4. Creates client SELECT-only assistant_pending_actions + 6 service_role-only queue RPCs
--   5. Updates review_coach_attendance to check is_active_org_member and block non-admin self-review
--   6. Adds atomic authenticated RPCs: reset_finance_categories_to_default, swap_class_head_coach, reorder_organization_belt

BEGIN;

-- 1. Active workspace member helper (blocks suspended organizations and inactive/removed members)
CREATE OR REPLACE FUNCTION public.is_active_org_member(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN public.organizations o ON o.id = m.organization_id
    WHERE m.organization_id = p_org_id
      AND p.auth_user_id = auth.uid()
      AND m.status = 'active'
      AND o.subscription_status IS DISTINCT FROM 'suspended'
  );
$$;
REVOKE ALL ON FUNCTION public.is_active_org_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_org_member(uuid) TO authenticated;

-- 2. Open class_assistant_chat to active org members (still strictly scoped to actor_id = auth.uid())
DROP POLICY IF EXISTS "Read own assistant chat" ON public.class_assistant_chat;
DROP POLICY IF EXISTS "Add to own assistant chat" ON public.class_assistant_chat;
DROP POLICY IF EXISTS "Remove own assistant chat" ON public.class_assistant_chat;

CREATE POLICY "Read own assistant chat" ON public.class_assistant_chat
  FOR SELECT TO authenticated
  USING (actor_id = (SELECT auth.uid()) AND public.is_active_org_member(organization_id));

CREATE POLICY "Add to own assistant chat" ON public.class_assistant_chat
  FOR INSERT TO authenticated
  WITH CHECK (actor_id = (SELECT auth.uid()) AND public.is_active_org_member(organization_id));

CREATE POLICY "Remove own assistant chat" ON public.class_assistant_chat
  FOR DELETE TO authenticated
  USING (actor_id = (SELECT auth.uid()) AND public.is_active_org_member(organization_id));

-- 3. Server-only idempotency ledger for POST /api/assistant
CREATE TABLE IF NOT EXISTS public.assistant_request_runs (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, request_id)
);

ALTER TABLE public.assistant_request_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_request_runs FROM PUBLIC, anon, authenticated;

-- service_role-only RPCs (API route validates JWT via getAssistantAccess() first; auth.uid() is NULL here)
CREATE OR REPLACE FUNCTION public.claim_assistant_request_run(
  p_org_id uuid,
  p_actor_id uuid,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.assistant_request_runs;
BEGIN
  INSERT INTO public.assistant_request_runs (organization_id, actor_id, request_id, status)
  VALUES (p_org_id, p_actor_id, p_request_id, 'running')
  ON CONFLICT (organization_id, actor_id, request_id) DO NOTHING
  RETURNING * INTO v_row;

  IF FOUND THEN
    RETURN jsonb_build_object('state', 'claimed');
  END IF;

  SELECT * INTO v_row
  FROM public.assistant_request_runs
  WHERE organization_id = p_org_id
    AND actor_id = p_actor_id
    AND request_id = p_request_id
  FOR UPDATE;

  IF v_row.status = 'completed' THEN
    RETURN jsonb_build_object('state', 'completed', 'response', v_row.response);
  END IF;

  IF v_row.status = 'failed' THEN
    UPDATE public.assistant_request_runs
    SET status = 'running', response = NULL, updated_at = now()
    WHERE organization_id = p_org_id
      AND actor_id = p_actor_id
      AND request_id = p_request_id;
    RETURN jsonb_build_object('state', 'claimed');
  END IF;

  IF v_row.updated_at < now() - interval '90 seconds' THEN
    RETURN jsonb_build_object('state', 'stale');
  END IF;

  RETURN jsonb_build_object('state', 'running');
END;
$$;
REVOKE ALL ON FUNCTION public.claim_assistant_request_run(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_assistant_request_run(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_assistant_request_run(
  p_org_id uuid,
  p_actor_id uuid,
  p_request_id uuid,
  p_status text,
  p_response jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_status NOT IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'Trạng thái request run không hợp lệ.';
  END IF;

  UPDATE public.assistant_request_runs
  SET status = p_status,
      response = p_response,
      updated_at = now()
  WHERE organization_id = p_org_id
    AND actor_id = p_actor_id
    AND request_id = p_request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_assistant_request_run(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_assistant_request_run(uuid, uuid, uuid, text, jsonb) TO service_role;

-- 4. Confirmation queue (SELECT-only for owner user; all writes strictly via service_role RPCs)
CREATE TABLE IF NOT EXISTS public.assistant_pending_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chat_request_id uuid NOT NULL,
  tool_name text NOT NULL,
  args jsonb NOT NULL CHECK (jsonb_typeof(args) = 'object'),
  preview jsonb NOT NULL CHECK (jsonb_typeof(preview) = 'object'),
  risk_category text NOT NULL CHECK (
    risk_category IN ('delete', 'finance', 'payroll', 'permission', 'attendance_review', 'bulk', 'settings')
  ),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'executing', 'confirmed', 'cancelled', 'expired', 'failed')
  ),
  result_summary text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  resolved_at timestamptz
);

CREATE INDEX IF NOT EXISTS assistant_pending_actions_user_recent_idx
  ON public.assistant_pending_actions (organization_id, actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_pending_actions_chat_idx
  ON public.assistant_pending_actions (organization_id, actor_id, chat_request_id);

ALTER TABLE public.assistant_pending_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_pending_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.assistant_pending_actions TO authenticated;

DROP POLICY IF EXISTS "Read own pending assistant actions" ON public.assistant_pending_actions;
CREATE POLICY "Read own pending assistant actions" ON public.assistant_pending_actions
  FOR SELECT TO authenticated
  USING (actor_id = (SELECT auth.uid()) AND public.is_active_org_member(organization_id));

CREATE OR REPLACE FUNCTION public.create_assistant_pending_action(
  p_org_id uuid,
  p_actor_id uuid,
  p_chat_request_id uuid,
  p_tool_name text,
  p_args jsonb,
  p_preview jsonb,
  p_risk_category text
)
RETURNS public.assistant_pending_actions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.assistant_pending_actions;
BEGIN
  INSERT INTO public.assistant_pending_actions (
    organization_id, actor_id, chat_request_id, tool_name, args, preview, risk_category
  )
  VALUES (
    p_org_id, p_actor_id, p_chat_request_id, p_tool_name, p_args, p_preview, p_risk_category
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.create_assistant_pending_action(uuid, uuid, uuid, text, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_assistant_pending_action(uuid, uuid, uuid, text, jsonb, jsonb, text) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_assistant_pending_action(
  p_org_id uuid,
  p_actor_id uuid,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.assistant_pending_actions;
BEGIN
  SELECT * INTO v_row
  FROM public.assistant_pending_actions
  WHERE id = p_action_id
    AND organization_id = p_org_id
    AND actor_id = p_actor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found', 'action', NULL);
  END IF;

  IF v_row.status = 'pending' AND v_row.expires_at <= now() THEN
    UPDATE public.assistant_pending_actions
    SET status = 'expired', resolved_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN jsonb_build_object('state', 'expired', 'action', to_jsonb(v_row) - 'args');
  END IF;

  IF v_row.status = 'pending' AND v_row.expires_at > now() THEN
    UPDATE public.assistant_pending_actions
    SET status = 'executing'
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN jsonb_build_object('state', 'claimed', 'action', to_jsonb(v_row));
  END IF;

  RETURN jsonb_build_object('state', 'conflict', 'action', to_jsonb(v_row) - 'args');
END;
$$;
REVOKE ALL ON FUNCTION public.claim_assistant_pending_action(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_assistant_pending_action(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_assistant_pending_action(
  p_org_id uuid,
  p_actor_id uuid,
  p_action_id uuid,
  p_status text,
  p_summary text,
  p_error text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.assistant_pending_actions;
BEGIN
  IF p_status NOT IN ('confirmed', 'failed') THEN
    RAISE EXCEPTION 'Trạng thái kết quả không hợp lệ.';
  END IF;

  UPDATE public.assistant_pending_actions
  SET status = p_status,
      result_summary = p_summary,
      error_message = p_error,
      resolved_at = now()
  WHERE id = p_action_id
    AND organization_id = p_org_id
    AND actor_id = p_actor_id
    AND status = 'executing'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false);
  END IF;

  RETURN jsonb_build_object('updated', true, 'action', to_jsonb(v_row) - 'args');
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_assistant_pending_action(uuid, uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_assistant_pending_action(uuid, uuid, uuid, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_assistant_pending_action(
  p_org_id uuid,
  p_actor_id uuid,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.assistant_pending_actions;
BEGIN
  SELECT * INTO v_row
  FROM public.assistant_pending_actions
  WHERE id = p_action_id
    AND organization_id = p_org_id
    AND actor_id = p_actor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found', 'action', NULL);
  END IF;

  IF v_row.status = 'pending' AND v_row.expires_at <= now() THEN
    UPDATE public.assistant_pending_actions
    SET status = 'expired', resolved_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN jsonb_build_object('state', 'expired', 'action', to_jsonb(v_row) - 'args');
  END IF;

  IF v_row.status = 'pending' THEN
    UPDATE public.assistant_pending_actions
    SET status = 'cancelled', resolved_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
    RETURN jsonb_build_object('state', 'cancelled', 'action', to_jsonb(v_row) - 'args');
  END IF;

  RETURN jsonb_build_object('state', 'conflict', 'action', to_jsonb(v_row) - 'args');
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_assistant_pending_action(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_assistant_pending_action(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_pending_assistant_actions_for_user(
  p_org_id uuid,
  p_actor_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.assistant_pending_actions
  SET status = 'cancelled', resolved_at = now()
  WHERE organization_id = p_org_id
    AND actor_id = p_actor_id
    AND status = 'pending';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_pending_assistant_actions_for_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_pending_assistant_actions_for_user(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_assistant_state(
  p_org_id uuid,
  p_actor_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.assistant_pending_actions
  SET status = 'expired', resolved_at = now()
  WHERE organization_id = p_org_id
    AND actor_id = p_actor_id
    AND status = 'pending'
    AND expires_at <= now();

  DELETE FROM public.assistant_pending_actions
  WHERE organization_id = p_org_id
    AND actor_id = p_actor_id
    AND status IN ('cancelled', 'expired', 'confirmed', 'failed')
    AND created_at < now() - interval '48 hours';

  DELETE FROM public.assistant_request_runs
  WHERE organization_id = p_org_id
    AND actor_id = p_actor_id
    AND created_at < now() - interval '48 hours';
END;
$$;
REVOKE ALL ON FUNCTION public.prune_assistant_state(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_assistant_state(uuid, uuid) TO service_role;

-- 5. Business RPCs (authenticated JWT; enforce is_active_org_member inside)

-- 5.1. review_coach_attendance: add active-member check & block non-admin self-review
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
  IF NOT public.is_active_org_member(p_org_id)
    OR NOT public.has_workspace_permission(p_org_id, 'manage_attendance') THEN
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

  -- Non-admin/non-owner roles (such as default head_coach) cannot approve or adjust their own attendance.
  IF NOT public.is_org_admin(p_org_id)
    AND v_assignment.coach_id IN (SELECT public.get_my_coach_id()) THEN
    RAISE EXCEPTION 'Bạn không thể tự duyệt hoặc điều chỉnh công của chính mình.';
  END IF;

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

-- 5.2. Atomic reset of finance categories to default template
CREATE OR REPLACE FUNCTION public.reset_finance_categories_to_default(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_active_org_member(p_org_id) OR NOT public.is_org_admin(p_org_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên hoặc Chủ sở hữu mới có quyền khôi phục danh mục mặc định.';
  END IF;

  DELETE FROM public.finance_categories WHERE organization_id = p_org_id AND parent_id IS NOT NULL;
  DELETE FROM public.finance_categories WHERE organization_id = p_org_id;
  PERFORM public.seed_default_finance_categories_for_org(p_org_id);
END;
$$;
REVOKE ALL ON FUNCTION public.reset_finance_categories_to_default(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_finance_categories_to_default(uuid) TO authenticated;

-- 5.3. Atomic swap of class HEAD_COACH
CREATE OR REPLACE FUNCTION public.swap_class_head_coach(
  p_org_id uuid,
  p_class_id uuid,
  p_coach_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target public.class_coaches;
BEGIN
  IF NOT public.is_active_org_member(p_org_id) OR NOT public.is_org_admin(p_org_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên hoặc Chủ sở hữu mới có quyền thay đổi HLV trưởng của lớp.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.venue_classes WHERE id = p_class_id AND organization_id = p_org_id) THEN
    RAISE EXCEPTION 'Lớp học không tồn tại trong tổ chức.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.coaches WHERE id = p_coach_id AND organization_id = p_org_id AND status = 'active') THEN
    RAISE EXCEPTION 'HLV không tồn tại hoặc đang ngừng hoạt động.';
  END IF;

  SELECT * INTO v_target
  FROM public.class_coaches
  WHERE organization_id = p_org_id
    AND class_id = p_class_id
    AND coach_id = p_coach_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HLV chưa được phân công vào lớp này. Hãy thêm HLV vào lớp trước.';
  END IF;

  IF upper(v_target.role) = 'HEAD_COACH' THEN
    RETURN;
  END IF;

  UPDATE public.class_coaches
  SET role = 'ASSISTANT_COACH', updated_at = now()
  WHERE organization_id = p_org_id
    AND class_id = p_class_id
    AND upper(role) = 'HEAD_COACH'
    AND id <> v_target.id;

  UPDATE public.class_coaches
  SET role = 'HEAD_COACH', updated_at = now()
  WHERE id = v_target.id
    AND organization_id = p_org_id;
END;
$$;
REVOKE ALL ON FUNCTION public.swap_class_head_coach(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.swap_class_head_coach(uuid, uuid, uuid) TO authenticated;

-- 5.4. Atomic belt reorder avoiding non-deferrable unique_org_display_order collisions
CREATE OR REPLACE FUNCTION public.reorder_organization_belt(
  p_org_id uuid,
  p_belt_id uuid,
  p_new_order integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total integer;
  v_target_pos integer;
  v_ordered uuid[];
  v_i integer;
BEGIN
  IF NOT public.is_active_org_member(p_org_id) OR NOT public.is_org_admin(p_org_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên hoặc Chủ sở hữu mới có quyền sắp xếp cấp đai.';
  END IF;

  PERFORM 1 FROM public.organization_belts
  WHERE organization_id = p_org_id
  ORDER BY display_order, created_at, id
  FOR UPDATE;

  SELECT array_agg(id ORDER BY display_order, created_at, id) INTO v_ordered
  FROM public.organization_belts
  WHERE organization_id = p_org_id;

  v_total := coalesce(cardinality(v_ordered), 0);
  IF v_total = 0 OR NOT (p_belt_id = ANY(v_ordered)) THEN
    RAISE EXCEPTION 'Không tìm thấy cấp đai trong tổ chức.';
  END IF;

  v_target_pos := least(greatest(coalesce(p_new_order, 1), 1), v_total);

  -- Remove target then re-insert at clamped position
  v_ordered := array_remove(v_ordered, p_belt_id);
  IF v_target_pos = 1 THEN
    v_ordered := array_prepend(p_belt_id, v_ordered);
  ELSIF v_target_pos > cardinality(v_ordered) THEN
    v_ordered := array_append(v_ordered, p_belt_id);
  ELSE
    v_ordered := v_ordered[1:v_target_pos - 1] || ARRAY[p_belt_id] || v_ordered[v_target_pos:cardinality(v_ordered)];
  END IF;

  -- First shift to negative temporary orders to avoid non-deferrable unique collisions
  FOR v_i IN 1..v_total LOOP
    UPDATE public.organization_belts
    SET display_order = -v_i
    WHERE id = v_ordered[v_i] AND organization_id = p_org_id;
  END LOOP;

  FOR v_i IN 1..v_total LOOP
    UPDATE public.organization_belts
    SET display_order = v_i
    WHERE id = v_ordered[v_i] AND organization_id = p_org_id;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.reorder_organization_belt(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_organization_belt(uuid, uuid, integer) TO authenticated;

COMMIT;
