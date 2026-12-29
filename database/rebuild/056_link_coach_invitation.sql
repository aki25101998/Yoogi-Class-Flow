-- 056_link_coach_invitation.sql
-- Allows inviting a real email directly onto an existing placeholder coach profile
-- (created by AI Assistant or Excel import with auth_user_id IS NULL) so accepting
-- the invitation links the auth account to the SAME coach/member record without losing
-- assigned classes, schedules, attendance, or payroll history.

BEGIN;

ALTER TABLE public.organization_invitations
  ADD COLUMN IF NOT EXISTS target_coach_id UUID REFERENCES public.coaches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_org_invitations_target_coach_pending
  ON public.organization_invitations (organization_id, target_coach_id)
  WHERE target_coach_id IS NOT NULL AND status = 'pending';

CREATE OR REPLACE FUNCTION public.accept_invitation(invitation_id UUID)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $func$
DECLARE
    v_user_id UUID;
    v_profile_id UUID;
    v_user_email TEXT;
    v_google_name TEXT;
    v_google_avatar TEXT;
    v_invitation RECORD;
    v_member_id UUID;
    v_existing_coach RECORD;
    v_existing_member RECORD;
    v_target RECORD;
BEGIN
    -- 1. Check authentication
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Not authenticated');
    END IF;

    -- 2. Get auth user details as the SOURCE OF TRUTH
    SELECT email, raw_user_meta_data->>'full_name', raw_user_meta_data->>'avatar_url'
    INTO v_user_email, v_google_name, v_google_avatar
    FROM auth.users
    WHERE id = v_user_id;

    IF v_user_email IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Không tìm thấy email của tài khoản đăng nhập.');
    END IF;

    -- 3. Lock invitation row to prevent race conditions
    SELECT * INTO v_invitation
    FROM public.organization_invitations
    WHERE id = invitation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN json_build_object('success', false, 'error', 'Không tìm thấy lời mời.');
    END IF;

    -- 4. Check invitation status
    IF v_invitation.status = 'accepted' THEN
        SELECT m.id INTO v_member_id
        FROM public.organization_members m
        JOIN public.profiles p ON m.user_id = p.id
        WHERE p.auth_user_id = v_user_id AND m.organization_id = v_invitation.organization_id;

        IF v_member_id IS NOT NULL THEN
            RETURN json_build_object('success', true, 'member_id', v_member_id, 'message', 'Đã nhận lời mời trước đó.');
        ELSE
            RETURN json_build_object('success', false, 'error', 'Lời mời này đã được sử dụng.');
        END IF;
    END IF;

    IF v_invitation.status = 'revoked' THEN
        RETURN json_build_object('success', false, 'error', 'Lời mời đã bị thu hồi.');
    END IF;
    IF v_invitation.status = 'expired' THEN
        RETURN json_build_object('success', false, 'error', 'Lời mời đã hết hạn.');
    END IF;
    IF v_invitation.status != 'pending' THEN
        RETURN json_build_object('success', false, 'error', 'Lời mời không hợp lệ.');
    END IF;

    -- 5. Check expiry
    IF v_invitation.expires_at IS NOT NULL AND v_invitation.expires_at < now() THEN
        UPDATE public.organization_invitations SET status = 'expired' WHERE id = invitation_id;
        RETURN json_build_object('success', false, 'error', 'Lời mời đã hết hạn.');
    END IF;

    -- 6. Check exact email match
    IF lower(btrim(v_invitation.email)) != lower(btrim(v_user_email)) THEN
        RETURN json_build_object(
            'success', false,
            'error', 'Lời mời này được gửi tới ' || v_invitation.email || '. Vui lòng đăng nhập bằng đúng tài khoản được mời.'
        );
    END IF;

    -- 7. Linked placeholder coach flow (preserves classes, schedules, attendance, and payroll)
    IF v_invitation.target_coach_id IS NOT NULL THEN
        SELECT c.id AS coach_id,
               m.id AS member_id,
               m.role AS member_role,
               p.id AS profile_id,
               p.auth_user_id
        INTO v_target
        FROM public.coaches c
        JOIN public.organization_members m
          ON m.id = c.organization_member_id
         AND m.organization_id = v_invitation.organization_id
        JOIN public.profiles p
          ON p.id = m.user_id
        WHERE c.id = v_invitation.target_coach_id
          AND c.organization_id = v_invitation.organization_id
        FOR UPDATE OF c, m, p;

        IF NOT FOUND THEN
            UPDATE public.organization_invitations SET status = 'revoked' WHERE id = invitation_id;
            RETURN json_build_object('success', false, 'error', 'Hồ sơ HLV cần liên kết không còn tồn tại.');
        END IF;

        IF v_target.auth_user_id IS NOT NULL THEN
            IF v_target.auth_user_id = v_user_id THEN
                UPDATE public.organization_invitations
                SET status = 'accepted', accepted_at = now()
                WHERE id = invitation_id;
                RETURN json_build_object('success', true, 'member_id', v_target.member_id, 'profile_id', v_target.profile_id, 'coach_id', v_target.coach_id);
            END IF;
            UPDATE public.organization_invitations SET status = 'revoked' WHERE id = invitation_id;
            RETURN json_build_object('success', false, 'error', 'Hồ sơ HLV này đã được gắn với một tài khoản khác.');
        END IF;

        -- Does the signing-in auth user already have a profile (e.g. belongs to another workspace)?
        SELECT id INTO v_profile_id
        FROM public.profiles
        WHERE auth_user_id = v_user_id
        LIMIT 1;

        IF v_profile_id IS NULL THEN
            -- Case A: Brand-new user — attach auth_user_id directly onto the placeholder profile.
            UPDATE public.profiles
            SET auth_user_id = v_user_id,
                email = v_user_email,
                name = COALESCE(NULLIF(btrim(name), ''), v_google_name, split_part(v_user_email, '@', 1)),
                avatar_url = COALESCE(NULLIF(avatar_url, ''), v_google_avatar),
                last_active_workspace = v_invitation.organization_id,
                updated_at = now()
            WHERE id = v_target.profile_id
              AND auth_user_id IS NULL;

            IF NOT FOUND THEN
                RETURN json_build_object('success', false, 'error', 'Không thể liên kết hồ sơ HLV. Vui lòng thử lại.');
            END IF;

            v_profile_id := v_target.profile_id;
        ELSE
            -- Case B: Existing auth user — verify they aren't already another member of this org.
            SELECT * INTO v_existing_member
            FROM public.organization_members
            WHERE organization_id = v_invitation.organization_id
              AND user_id = v_profile_id
              AND id <> v_target.member_id;

            IF FOUND THEN
                UPDATE public.organization_invitations SET status = 'revoked' WHERE id = invitation_id;
                RETURN json_build_object(
                    'success', false,
                    'error', 'Tài khoản này đã có hồ sơ thành viên khác trong trung tâm. Vui lòng kiểm tra lại.'
                );
            END IF;

            UPDATE public.organization_members
            SET user_id = v_profile_id,
                updated_at = now()
            WHERE id = v_target.member_id;

            UPDATE public.profiles
            SET last_active_workspace = v_invitation.organization_id,
                updated_at = now()
            WHERE id = v_profile_id;

            -- Remove placeholder profile only if nothing else references it.
            DELETE FROM public.profiles p
            WHERE p.id = v_target.profile_id
              AND p.auth_user_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = p.id)
              AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.owner_id = p.id)
              AND NOT EXISTS (SELECT 1 FROM public.organization_invitations i WHERE i.invited_by = p.id)
              AND NOT EXISTS (SELECT 1 FROM public.version_history vh WHERE vh.created_by = p.id);
        END IF;

        -- Activate membership & coach while preserving coach_id and member_id (never downgrade owner).
        UPDATE public.organization_members
        SET role = CASE WHEN v_target.member_role = 'owner' THEN 'owner' ELSE v_invitation.role END,
            status = 'active',
            permissions = CASE
              WHEN v_target.member_role = 'owner' THEN permissions
              ELSE COALESCE(v_invitation.permissions, '[]'::jsonb)
            END,
            updated_at = now()
        WHERE id = v_target.member_id;

        UPDATE public.coaches
        SET status = 'active',
            updated_at = now()
        WHERE id = v_target.coach_id;

        UPDATE public.organization_invitations
        SET status = 'accepted', accepted_at = now()
        WHERE id = invitation_id;

        RETURN json_build_object(
            'success', true,
            'member_id', v_target.member_id,
            'profile_id', v_profile_id,
            'coach_id', v_target.coach_id,
            'linked', true
        );
    END IF;

    -- 8. Standard invitation flow (no target_coach_id)
    INSERT INTO public.profiles (auth_user_id, email, name, avatar_url)
    VALUES (
        v_user_id,
        v_user_email,
        COALESCE(v_google_name, split_part(v_user_email, '@', 1)),
        v_google_avatar
    )
    ON CONFLICT (auth_user_id) DO UPDATE
    SET email = EXCLUDED.email,
        name = COALESCE(NULLIF(public.profiles.name, ''), EXCLUDED.name),
        avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url)
    RETURNING id INTO v_profile_id;

    SELECT * INTO v_existing_member
    FROM public.organization_members
    WHERE organization_id = v_invitation.organization_id AND user_id = v_profile_id;

    IF v_existing_member IS NOT NULL THEN
        IF v_existing_member.status = 'active' THEN
            UPDATE public.organization_invitations SET status = 'revoked' WHERE id = invitation_id;
            RETURN json_build_object('success', false, 'error', 'Bạn đã là thành viên của tổ chức này với một vai trò khác. Lời mời đã bị hủy.');
        ELSE
            UPDATE public.organization_members
            SET role = v_invitation.role,
                status = 'active',
                permissions = COALESCE(v_invitation.permissions, '[]'::jsonb)
            WHERE id = v_existing_member.id
            RETURNING id INTO v_member_id;
        END IF;
    ELSE
        INSERT INTO public.organization_members (
            organization_id, user_id, role, status, permissions
        ) VALUES (
            v_invitation.organization_id, v_profile_id, v_invitation.role, 'active', COALESCE(v_invitation.permissions, '[]'::jsonb)
        )
        RETURNING id INTO v_member_id;
    END IF;

    IF v_invitation.role IN ('head_coach', 'assistant_coach', 'admin', 'owner') THEN
        SELECT * INTO v_existing_coach
        FROM public.coaches
        WHERE organization_member_id = v_member_id
        LIMIT 1;

        IF v_existing_coach IS NOT NULL THEN
            UPDATE public.coaches SET status = 'active' WHERE id = v_existing_coach.id;
        ELSE
            INSERT INTO public.coaches (organization_id, organization_member_id, status)
            VALUES (v_invitation.organization_id, v_member_id, 'active');
        END IF;
    END IF;

    UPDATE public.profiles
    SET last_active_workspace = v_invitation.organization_id
    WHERE id = v_profile_id;

    UPDATE public.organization_invitations
    SET status = 'accepted', accepted_at = now()
    WHERE id = invitation_id;

    RETURN json_build_object('success', true, 'member_id', v_member_id, 'profile_id', v_profile_id);
EXCEPTION
    WHEN OTHERS THEN
        RETURN json_build_object('success', false, 'error', SQLERRM);
END;
$func$;

REVOKE ALL ON FUNCTION public.accept_invitation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_invitation(uuid) TO authenticated;

COMMIT;
