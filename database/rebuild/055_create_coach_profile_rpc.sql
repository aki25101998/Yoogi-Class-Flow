-- 055_create_coach_profile_rpc.sql
-- Adds atomic authenticated RPC public.create_coach_profile so Admins/Owners (and the AI Assistant)
-- can create a coach profile directly from just a name (without requiring an email/auth account yet),
-- matching the placeholder profile pattern already used by import_coaches_batch and seed_sample_data.

BEGIN;

CREATE OR REPLACE FUNCTION public.create_coach_profile(
  p_org_id uuid,
  p_name text,
  p_role text DEFAULT 'assistant_coach',
  p_email text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_nickname text DEFAULT NULL,
  p_level text DEFAULT NULL,
  p_membership_number text DEFAULT NULL,
  p_cccd text DEFAULT NULL,
  p_dob text DEFAULT NULL,
  p_gender text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_norm_name text;
  v_role text;
  v_email text;
  v_profile_id uuid;
  v_member_id uuid;
  v_member_status text;
  v_coach_id uuid;
  v_existing record;
  v_is_placeholder boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để thực hiện thao tác này.';
  END IF;

  IF NOT public.is_active_org_member(p_org_id) OR NOT public.is_org_admin(p_org_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên hoặc Chủ sở hữu mới có quyền thêm huấn luyện viên.';
  END IF;

  v_name := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'Tên huấn luyện viên phải từ 1 đến 120 ký tự.';
  END IF;
  v_norm_name := lower(v_name);

  v_role := COALESCE(NULLIF(btrim(p_role), ''), 'assistant_coach');
  IF v_role NOT IN ('head_coach', 'assistant_coach') THEN
    RAISE EXCEPTION 'Vai trò HLV khi tạo hồ sơ nhanh chỉ chấp nhận head_coach hoặc assistant_coach.';
  END IF;

  v_email := lower(NULLIF(btrim(p_email), ''));
  IF v_email IS NOT NULL THEN
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'Email huấn luyện viên không hợp lệ.';
    END IF;

    -- Check if email already belongs to a member in this organization.
    SELECT c.id AS coach_id,
           m.id AS member_id,
           p.id AS profile_id,
           p.name,
           p.email,
           m.role,
           c.status
    INTO v_existing
    FROM public.profiles p
    JOIN public.organization_members m
      ON m.user_id = p.id
     AND m.organization_id = p_org_id
    LEFT JOIN public.coaches c
      ON c.organization_member_id = m.id
     AND c.organization_id = p_org_id
    WHERE lower(btrim(p.email)) = v_email
    LIMIT 1;

    IF FOUND THEN
      IF v_existing.coach_id IS NOT NULL THEN
        RETURN jsonb_build_object(
          'created', false,
          'already_exists', true,
          'coach_id', v_existing.coach_id,
          'member_id', v_existing.member_id,
          'profile_id', v_existing.profile_id,
          'name', v_existing.name,
          'email', CASE WHEN v_existing.email LIKE '%@yoogi.invalid' THEN NULL ELSE v_existing.email END,
          'role', v_existing.role,
          'status', v_existing.status
        );
      END IF;

      -- Existing member in this org without a coach record yet.
      SELECT status INTO v_member_status FROM public.organization_members WHERE id = v_existing.member_id;
      IF v_member_status <> 'active' THEN
        RAISE EXCEPTION 'Thành viên với email này hiện không ở trạng thái hoạt động.';
      END IF;

      INSERT INTO public.coaches (
        organization_id, organization_member_id, nickname, phone, cccd, level,
        membership_number, dob, gender, address, note, status
      ) VALUES (
        p_org_id,
        v_existing.member_id,
        COALESCE(btrim(p_nickname), ''),
        COALESCE(btrim(p_phone), ''),
        COALESCE(btrim(p_cccd), ''),
        COALESCE(btrim(p_level), ''),
        COALESCE(btrim(p_membership_number), ''),
        NULLIF(btrim(COALESCE(p_dob, '')), ''),
        NULLIF(btrim(COALESCE(p_gender, '')), ''),
        NULLIF(btrim(COALESCE(p_address, '')), ''),
        NULLIF(btrim(COALESCE(p_note, '')), ''),
        'active'
      )
      RETURNING id INTO v_coach_id;

      RETURN jsonb_build_object(
        'created', true,
        'already_exists', false,
        'coach_id', v_coach_id,
        'member_id', v_existing.member_id,
        'profile_id', v_existing.profile_id,
        'name', v_existing.name,
        'email', CASE WHEN v_existing.email LIKE '%@yoogi.invalid' THEN NULL ELSE v_existing.email END,
        'role', v_existing.role,
        'status', 'active'
      );
    END IF;

    -- Do not attach an existing account/profile from another tenant silently.
    IF EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE lower(btrim(p.email)) = v_email
    ) THEN
      RAISE EXCEPTION 'Email này đã tồn tại trên hệ thống. Vui lòng dùng tính năng mời thành viên để thêm vào trung tâm.';
    END IF;
  ELSE
    -- Deduplicate by exact normalized full name within the same organization when no email is given.
    SELECT c.id AS coach_id,
           m.id AS member_id,
           p.id AS profile_id,
           p.name,
           p.email,
           m.role,
           c.status
    INTO v_existing
    FROM public.coaches c
    JOIN public.organization_members m
      ON m.id = c.organization_member_id
     AND m.organization_id = p_org_id
    JOIN public.profiles p
      ON p.id = m.user_id
    WHERE c.organization_id = p_org_id
      AND lower(regexp_replace(btrim(p.name), '\s+', ' ', 'g')) = v_norm_name
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'created', false,
        'already_exists', true,
        'coach_id', v_existing.coach_id,
        'member_id', v_existing.member_id,
        'profile_id', v_existing.profile_id,
        'name', v_existing.name,
        'email', CASE WHEN v_existing.email LIKE '%@yoogi.invalid' THEN NULL ELSE v_existing.email END,
        'role', v_existing.role,
        'status', v_existing.status
      );
    END IF;

    v_email := 'no-email-' || gen_random_uuid()::text || '@yoogi.invalid';
    v_is_placeholder := true;
  END IF;

  INSERT INTO public.profiles (email, name)
  VALUES (v_email, v_name)
  RETURNING id INTO v_profile_id;

  INSERT INTO public.organization_members (organization_id, user_id, role, status, permissions)
  VALUES (p_org_id, v_profile_id, v_role, 'active', '[]'::jsonb)
  RETURNING id INTO v_member_id;

  INSERT INTO public.coaches (
    organization_id, organization_member_id, nickname, phone, cccd, level,
    membership_number, dob, gender, address, note, status
  ) VALUES (
    p_org_id,
    v_member_id,
    COALESCE(btrim(p_nickname), ''),
    COALESCE(btrim(p_phone), ''),
    COALESCE(btrim(p_cccd), ''),
    COALESCE(btrim(p_level), ''),
    COALESCE(btrim(p_membership_number), ''),
    NULLIF(btrim(COALESCE(p_dob, '')), ''),
    NULLIF(btrim(COALESCE(p_gender, '')), ''),
    NULLIF(btrim(COALESCE(p_address, '')), ''),
    NULLIF(btrim(COALESCE(p_note, '')), ''),
    'active'
  )
  RETURNING id INTO v_coach_id;

  RETURN jsonb_build_object(
    'created', true,
    'already_exists', false,
    'coach_id', v_coach_id,
    'member_id', v_member_id,
    'profile_id', v_profile_id,
    'name', v_name,
    'email', CASE WHEN v_is_placeholder THEN NULL ELSE v_email END,
    'role', v_role,
    'status', 'active'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_coach_profile(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_coach_profile(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text
) TO authenticated;

COMMIT;
