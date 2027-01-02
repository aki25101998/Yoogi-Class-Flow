-- 057_student_nickname_and_excel_import.sql
-- Adds students.nickname so coaches can recognize students by nickname, and upgrades
-- public.import_students_batch to import nickname and resolve current_belt_id from
-- belt_name (supports full belt name or numeric level like "8", "9", "10" / "Cấp 8").

BEGIN;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS nickname TEXT DEFAULT '';

CREATE OR REPLACE FUNCTION public.import_students_batch(
    p_org_id UUID,
    p_students JSONB,
    p_summary TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID;
    v_profile_id UUID;
    v_version_id UUID;
    v_student JSONB;
    v_venue_id UUID;
    v_belt_id UUID;
    v_belt_raw TEXT;
    v_belt_norm TEXT;
    v_level_num TEXT;
    v_success_count INT := 0;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
    END IF;

    IF NOT public.is_active_org_member(p_org_id) OR NOT public.is_org_admin(p_org_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Permission denied');
    END IF;

    SELECT id INTO v_profile_id FROM public.profiles WHERE auth_user_id = v_user_id LIMIT 1;

    INSERT INTO public.version_history (
        organization_id, version_number, summary, action_type, created_by
    ) VALUES (
        p_org_id,
        public.get_next_organization_version(p_org_id),
        COALESCE(p_summary, 'Nhập danh sách học viên từ Excel'),
        'IMPORT',
        v_profile_id
    ) RETURNING id INTO v_version_id;

    PERFORM set_config('app.current_version_id', v_version_id::text, true);

    FOR v_student IN SELECT * FROM jsonb_array_elements(p_students)
    LOOP
        BEGIN
            -- Resolve venue_id from venue_name
            v_venue_id := NULL;
            IF NULLIF(btrim(COALESCE(v_student->>'venue_name', '')), '') IS NOT NULL THEN
                SELECT id INTO v_venue_id
                FROM public.venues
                WHERE organization_id = p_org_id
                  AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))
                      = lower(regexp_replace(btrim(v_student->>'venue_name'), '\s+', ' ', 'g'))
                LIMIT 1;

                IF v_venue_id IS NULL THEN
                    SELECT id INTO v_venue_id
                    FROM public.venues
                    WHERE organization_id = p_org_id
                      AND name ILIKE btrim(v_student->>'venue_name')
                    LIMIT 1;
                END IF;

                IF v_venue_id IS NULL THEN
                    RAISE EXCEPTION 'Không tìm thấy địa điểm học: %', v_student->>'venue_name';
                END IF;
            ELSE
                RAISE EXCEPTION 'Địa điểm học không được để trống.';
            END IF;

            -- Resolve optional current_belt_id from belt_name (full name or numeric level like "8" / "Cấp 8")
            v_belt_id := NULL;
            v_belt_raw := NULLIF(regexp_replace(btrim(COALESCE(v_student->>'belt_name', '')), '\s+', ' ', 'g'), '');
            IF v_belt_raw IS NOT NULL THEN
                v_belt_norm := lower(v_belt_raw);

                -- 1. Exact case-insensitive match
                SELECT id INTO v_belt_id
                FROM public.organization_belts
                WHERE organization_id = p_org_id
                  AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = v_belt_norm
                LIMIT 1;

                -- 2. Match numeric level like "8", "10", or "Cấp 8" -> "(Cấp 8)"
                IF v_belt_id IS NULL AND v_belt_raw ~* '^(cấp\s*)?\d{1,2}$' THEN
                    v_level_num := regexp_replace(v_belt_raw, '\D', '', 'g');
                    SELECT id INTO v_belt_id
                    FROM public.organization_belts
                    WHERE organization_id = p_org_id
                      AND name ILIKE '%(Cấp ' || v_level_num || ')%'
                    ORDER BY display_order ASC
                    LIMIT 1;
                END IF;

                -- 3. Fallback partial match
                IF v_belt_id IS NULL THEN
                    SELECT id INTO v_belt_id
                    FROM public.organization_belts
                    WHERE organization_id = p_org_id
                      AND name ILIKE '%' || v_belt_raw || '%'
                    ORDER BY display_order ASC
                    LIMIT 1;
                END IF;

                IF v_belt_id IS NULL THEN
                    RAISE EXCEPTION 'Không tìm thấy cấp đai "%" trong hệ thống.', v_belt_raw;
                END IF;
            END IF;

            -- Validate required dob
            IF NULLIF(btrim(COALESCE(v_student->>'dob', '')), '') IS NULL THEN
                RAISE EXCEPTION 'Ngày sinh không được để trống đối với học viên: %', COALESCE(v_student->>'name', 'Không xác định');
            END IF;

            INSERT INTO public.students (
                organization_id,
                name,
                nickname,
                phone,
                parent_name,
                parent_phone,
                dob,
                current_belt_id,
                gender,
                external_id,
                venue_id,
                status
            ) VALUES (
                p_org_id,
                btrim(v_student->>'name'),
                COALESCE(btrim(v_student->>'nickname'), ''),
                NULLIF(btrim(COALESCE(v_student->>'phone', '')), ''),
                NULLIF(btrim(COALESCE(v_student->>'parent_name', '')), ''),
                NULLIF(btrim(COALESCE(v_student->>'parent_phone', '')), ''),
                btrim(v_student->>'dob'),
                v_belt_id,
                NULLIF(btrim(COALESCE(v_student->>'gender', '')), ''),
                NULLIF(btrim(COALESCE(v_student->>'external_id', '')), ''),
                v_venue_id,
                'active'
            );
            v_success_count := v_success_count + 1;
        EXCEPTION WHEN unique_violation THEN
            RAISE EXCEPTION 'Trùng lặp dữ liệu: %', v_student->>'name';
        END;
    END LOOP;

    RETURN jsonb_build_object('success', true, 'count', v_success_count);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.import_students_batch(UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_students_batch(UUID, JSONB, TEXT) TO authenticated;

COMMIT;
