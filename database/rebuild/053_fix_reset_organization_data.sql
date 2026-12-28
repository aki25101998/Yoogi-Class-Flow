-- 053_fix_reset_organization_data.sql
-- Migration: Replace broken wrapped reset_organization_data with a single atomic function
-- Fixes:
--   1. Removes stale DELETE on salary_rule_tiers WHERE organization_id = ... (column does not exist; delete via rule_id)
--   2. Removes stale DELETE on teacher_salary_sessions (renamed to class_sessions in 015)
--   3. Resolves public.profiles.id from auth.uid() for version_history.created_by FK
--   4. Runs coach_payroll_disbursements/lines deletion inside the same EXCEPTION subtransaction for full atomicity
--   5. Handles legacy public.venue_coaches if present and deletes coach_attendance_events/payroll_payments cleanly
--   6. Drops obsolete reset_organization_data_before_coach_payroll wrapper target

BEGIN;

CREATE OR REPLACE FUNCTION public.reset_organization_data(p_target_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_profile_id uuid;
  v_owner_member_id uuid;
  v_owner_coach_id uuid;
  v_actor_profile_id uuid;
  v_prev_disable_audit text := current_setting('app.disable_audit', true);
BEGIN
  -- 1. Security Check: Only admin, owner or platform founder can reset
  IF NOT (public.is_org_admin(p_target_org_id) OR public.is_platform_founder()) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Chỉ Quản trị viên (Admin) hoặc Chủ sở hữu mới có quyền xóa toàn bộ dữ liệu tổ chức.'
    );
  END IF;

  -- 2. Identify Owner to preserve
  SELECT owner_id INTO v_owner_profile_id
  FROM public.organizations
  WHERE id = p_target_org_id;

  IF v_owner_profile_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Không tìm thấy tổ chức.');
  END IF;

  SELECT id INTO v_owner_member_id
  FROM public.organization_members
  WHERE organization_id = p_target_org_id AND user_id = v_owner_profile_id
  LIMIT 1;

  IF v_owner_member_id IS NOT NULL THEN
    SELECT id INTO v_owner_coach_id
    FROM public.coaches
    WHERE organization_id = p_target_org_id AND organization_member_id = v_owner_member_id
    LIMIT 1;
  END IF;

  -- Resolve acting profile ID (version_history.created_by references public.profiles.id, not auth.users.id)
  IF auth.uid() IS NOT NULL THEN
    SELECT id INTO v_actor_profile_id
    FROM public.profiles
    WHERE auth_user_id = auth.uid()
    LIMIT 1;
  END IF;

  -- 3. Disable audit triggers during bulk reset (prevents trigger floods and
  --    avoids capture_version_history referencing missing organization_id on salary_rule_tiers)
  PERFORM set_config('app.disable_audit', 'true', true);

  -- 4. Delete coach payroll projections before sessions, adjustments, payments, and coaches
  DELETE FROM public.coach_payroll_disbursements WHERE organization_id = p_target_org_id;
  DELETE FROM public.coach_payroll_lines WHERE organization_id = p_target_org_id;

  -- 5. Delete operational attendance & sessions
  DELETE FROM public.coach_attendance_events WHERE organization_id = p_target_org_id;
  DELETE FROM public.student_session_attendance WHERE organization_id = p_target_org_id;
  DELETE FROM public.session_coaches WHERE organization_id = p_target_org_id;
  DELETE FROM public.attendance WHERE organization_id = p_target_org_id;
  DELETE FROM public.student_attendance WHERE organization_id = p_target_org_id;
  DELETE FROM public.class_sessions WHERE organization_id = p_target_org_id;

  -- 6. Delete schedules
  DELETE FROM public.schedule_coaches WHERE organization_id = p_target_org_id;
  DELETE FROM public.schedules WHERE organization_id = p_target_org_id;

  -- 7. Delete financial & payroll data
  DELETE FROM public.tuition WHERE organization_id = p_target_org_id;
  DELETE FROM public.payroll_payment_sessions WHERE organization_id = p_target_org_id;
  DELETE FROM public.payroll_payments WHERE organization_id = p_target_org_id;
  DELETE FROM public.finance_transactions WHERE organization_id = p_target_org_id;
  DELETE FROM public.salary_adjustments WHERE organization_id = p_target_org_id;
  DELETE FROM public.payroll_periods WHERE organization_id = p_target_org_id;
  DELETE FROM public.salary_profiles WHERE organization_id = p_target_org_id;
  -- salary_rule_tiers has no organization_id column; scope deletion via salary_rules.rule_id
  DELETE FROM public.salary_rule_tiers WHERE rule_id IN (
    SELECT id FROM public.salary_rules WHERE organization_id = p_target_org_id
  );
  DELETE FROM public.salary_rules WHERE organization_id = p_target_org_id;
  DELETE FROM public.salary_audit_logs WHERE organization_id = p_target_org_id;
  DELETE FROM public.teacher_salaries WHERE organization_id = p_target_org_id;

  -- 8. Delete students & enrollments
  DELETE FROM public.class_students WHERE organization_id = p_target_org_id;
  DELETE FROM public.students WHERE organization_id = p_target_org_id;

  -- 9. Delete classes & venues (including legacy venue_coaches table if present)
  DELETE FROM public.class_coaches WHERE organization_id = p_target_org_id;
  DELETE FROM public.venue_classes WHERE organization_id = p_target_org_id;
  IF to_regclass('public.venue_coaches') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.venue_coaches WHERE organization_id = $1' USING p_target_org_id;
  END IF;
  DELETE FROM public.venues WHERE organization_id = p_target_org_id;

  -- 10. Delete belts
  DELETE FROM public.organization_belts WHERE organization_id = p_target_org_id;

  -- 11. Delete invitations & other members/coaches (preserving owner)
  DELETE FROM public.organization_invitations WHERE organization_id = p_target_org_id;

  IF v_owner_coach_id IS NOT NULL THEN
    DELETE FROM public.coaches WHERE organization_id = p_target_org_id AND id != v_owner_coach_id;
  ELSE
    DELETE FROM public.coaches WHERE organization_id = p_target_org_id;
  END IF;

  IF v_owner_member_id IS NOT NULL THEN
    DELETE FROM public.organization_members WHERE organization_id = p_target_org_id AND id != v_owner_member_id;
  ELSE
    DELETE FROM public.organization_members WHERE organization_id = p_target_org_id AND role != 'owner';
  END IF;

  -- 12. Record in version history
  INSERT INTO public.version_history (
    organization_id,
    version_number,
    summary,
    action_type,
    created_by
  )
  VALUES (
    p_target_org_id,
    public.get_next_organization_version(p_target_org_id),
    'Xóa toàn bộ dữ liệu tổ chức (Khôi phục trạng thái trắng khởi tạo)',
    'RESTORE',
    v_actor_profile_id
  );

  PERFORM set_config('app.disable_audit', coalesce(v_prev_disable_audit, ''), true);

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Đã xóa toàn bộ dữ liệu tổ chức thành công. Hệ thống đã trở về trạng thái sạch sẽ.'
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object(
    'success', false,
    'error', 'Lỗi khi xóa dữ liệu tổ chức: ' || SQLERRM
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reset_organization_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_organization_data(uuid) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.reset_organization_data_before_coach_payroll(uuid);

COMMIT;
