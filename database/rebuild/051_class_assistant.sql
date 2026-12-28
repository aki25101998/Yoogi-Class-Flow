CREATE TABLE public.class_assistant_requests (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  results jsonb NOT NULL,
  PRIMARY KEY (organization_id, actor_id, request_id)
);

ALTER TABLE public.class_assistant_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_assistant_requests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.class_assistant_place_key(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT trim(regexp_replace(translate(regexp_replace(normalize(lower(value), NFD), U&'[\0300-\036F]', '', 'g'),
                                       'đ', 'd'), '[^a-z0-9]+', ' ', 'g'));
$$;

CREATE FUNCTION public.apply_class_assistant_operations(p_organization_id uuid, p_request_id uuid, p_operations jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
  v_item jsonb;
  v_fields jsonb;
  v_results jsonb;
  v_result jsonb;
  v_source text;
  v_label text;
  v_name text;
  v_dob date;
  v_venue text;
  v_class text;
  v_belt text;
  v_matches uuid[];
  v_venue_id uuid;
  v_class_id uuid;
  v_belt_id uuid;
  v_student_id uuid;
  v_coach_id uuid;
  v_touched_coaches uuid[] := '{}';
  v_written boolean;
BEGIN
  IF NOT public.is_org_admin(p_organization_id) OR EXISTS (
    SELECT 1 FROM public.organizations WHERE id = p_organization_id AND subscription_status = 'suspended'
  ) THEN
    RAISE EXCEPTION 'Bạn cần quyền quản trị trung tâm để dùng trợ lý.' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO STRICT v_actor FROM public.profiles WHERE auth_user_id = auth.uid();
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'Thiếu mã yêu cầu.'; END IF;
  -- Serialize assistant writes in this workspace, including duplicate checks and retries.
  PERFORM pg_advisory_xact_lock(hashtextextended('class_assistant:' || p_organization_id::text, 0));
  SELECT results INTO v_results FROM public.class_assistant_requests
    WHERE organization_id = p_organization_id AND actor_id = v_actor AND request_id = p_request_id;
  IF FOUND OR p_operations IS NULL THEN RETURN v_results; END IF;

  IF jsonb_typeof(p_operations) IS DISTINCT FROM 'array' OR jsonb_array_length(p_operations) NOT BETWEEN 1 AND 312 THEN
    RAISE EXCEPTION 'Yêu cầu vượt giới hạn xử lý của trợ lý.';
  END IF;

  v_results := '[]'::jsonb;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_operations) LOOP
    v_fields := v_item->'fields';
    v_source := left(v_item->>'source', 100);
    v_label := left(v_item->>'label', 254);
    v_venue_id := NULL;
    v_class_id := NULL;
    v_belt_id := NULL;
    v_class := NULL;
    v_venue := NULL;

    BEGIN
      IF nullif(v_item->>'issue', '') IS NOT NULL THEN
        RAISE EXCEPTION '%', left(v_item->>'issue', 500);
      END IF;
      IF jsonb_typeof(v_fields) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Hồ sơ không hợp lệ.'; END IF;
      IF nullif(v_fields->>'dob', '') IS NOT NULL THEN
        IF v_fields->>'dob' !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Ngày sinh không hợp lệ.'; END IF;
        v_dob := (v_fields->>'dob')::date;
        IF v_dob < DATE '1900-01-01' OR v_dob > (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN
          RAISE EXCEPTION 'Ngày sinh không hợp lệ.';
        END IF;
      END IF;

      IF v_item->>'kind' = 'student' THEN
        v_name := nullif(trim(v_fields->>'name'), '');
        IF v_name IS NULL OR nullif(v_fields->>'dob', '') IS NULL THEN
          RAISE EXCEPTION 'Cần họ tên và ngày sinh của học viên.';
        END IF;

        IF EXISTS (SELECT 1 FROM public.students s WHERE s.organization_id = p_organization_id AND (
          (s.external_id IS NOT NULL AND lower(trim(s.external_id)) = lower(nullif(v_fields->>'external_id', '')))
          OR (lower(trim(s.name)) = lower(v_name) AND s.dob IN (v_dob::text, to_char(v_dob, 'DD/MM/YYYY'), to_char(v_dob, 'FMDD/FMMM/YYYY')))
        )) THEN
          v_result := jsonb_build_object('outcome', 'skipped', 'detail', 'Đã có học viên trùng mã hoặc trùng họ tên và ngày sinh.');
        ELSE
          IF nullif(v_fields->>'venue_name', '') IS NOT NULL THEN
            SELECT array_agg(id) INTO v_matches FROM public.venues
              WHERE organization_id = p_organization_id AND status = 'active'
                AND regexp_replace(public.class_assistant_place_key(name), '^(co so|chi nhanh) ', '') =
                    regexp_replace(public.class_assistant_place_key(v_fields->>'venue_name'), '^(co so|chi nhanh) ', '');
            IF coalesce(cardinality(v_matches), 0) <> 1 THEN
              RAISE EXCEPTION 'Chưa xác định được cơ sở. Hãy gửi tên cơ sở đang hoạt động.';
            END IF;
            v_venue_id := v_matches[1];
          END IF;

          IF nullif(v_fields->>'class_name', '') IS NOT NULL THEN
            SELECT array_agg(c.id) INTO v_matches FROM public.venue_classes c JOIN public.venues v ON v.id = c.venue_id
              WHERE c.organization_id = p_organization_id AND c.status = 'active' AND v.status = 'active'
                AND (v_venue_id IS NULL OR c.venue_id = v_venue_id)
                AND regexp_replace(public.class_assistant_place_key(c.name), '^lop ', '') =
                    regexp_replace(public.class_assistant_place_key(v_fields->>'class_name'), '^lop ', '');
            IF coalesce(cardinality(v_matches), 0) <> 1 THEN
              RAISE EXCEPTION 'Chưa xác định được lớp. Hãy gửi tên lớp và cơ sở đang hoạt động.';
            END IF;
            v_class_id := v_matches[1];
            SELECT venue_id, name INTO v_venue_id, v_class FROM public.venue_classes WHERE id = v_class_id;
          END IF;

          IF v_venue_id IS NULL THEN
            SELECT array_agg(id) INTO v_matches FROM public.venues WHERE organization_id = p_organization_id AND status = 'active';
            IF coalesce(cardinality(v_matches), 0) <> 1 THEN
              RAISE EXCEPTION 'Cho mình xin tên lớp hoặc cơ sở mà học viên sẽ theo học.';
            END IF;
            v_venue_id := v_matches[1];
          END IF;

          IF nullif(v_fields->>'belt_name', '') IS NOT NULL THEN
            v_belt := regexp_replace(public.class_assistant_place_key(v_fields->>'belt_name'), '^dai ', '');
            SELECT array_agg(id) INTO v_matches FROM public.organization_belts
              WHERE organization_id = p_organization_id AND is_active
                AND regexp_replace(public.class_assistant_place_key(name), '^dai ', '') = v_belt;
            IF coalesce(cardinality(v_matches), 0) <> 1 THEN
              RAISE EXCEPTION 'Chưa xác định được cấp đai. Hãy gửi tên đai đang dùng tại trung tâm.';
            END IF;
            v_belt_id := v_matches[1];
          END IF;

          SELECT name INTO v_venue FROM public.venues WHERE id = v_venue_id;
          INSERT INTO public.students (organization_id, name, dob, venue_id, current_belt_id, phone, parent_name,
            parent_phone, email, gender, address, note, external_id, status)
          VALUES (p_organization_id, v_name, v_dob::text, v_venue_id, v_belt_id, v_fields->>'phone', v_fields->>'parent_name',
            v_fields->>'parent_phone', v_fields->>'email', v_fields->>'gender', v_fields->>'address', v_fields->>'note',
            nullif(v_fields->>'external_id', ''), 'active') RETURNING id INTO v_student_id;

          IF v_class_id IS NOT NULL THEN
            INSERT INTO public.class_students (organization_id, class_id, student_id, status)
            VALUES (p_organization_id, v_class_id, v_student_id, 'active');
          END IF;
          v_result := jsonb_build_object('outcome', 'created', 'detail',
            CASE WHEN v_class IS NULL THEN format('Đã thêm tại %s. Hồ sơ đang chờ xếp lớp.', v_venue)
                 ELSE format('Đã thêm vào %s · %s.', v_class, v_venue) END);
        END IF;
      ELSIF v_item->>'kind' = 'coach' THEN
        IF nullif(v_fields->>'lookup_name', '') IS NULL AND nullif(v_fields->>'lookup_email', '') IS NULL
           AND nullif(v_fields->>'lookup_code', '') IS NULL THEN
          RAISE EXCEPTION 'Cho mình xin mã, email hiện tại hoặc họ tên HLV.';
        END IF;

        SELECT array_agg(c.id) INTO v_matches FROM public.coaches c
          JOIN public.organization_members m ON m.id = c.organization_member_id AND m.organization_id = c.organization_id
          JOIN public.profiles p ON p.id = m.user_id
          WHERE c.organization_id = p_organization_id
            AND (nullif(v_fields->>'lookup_code', '') IS NULL OR lower(trim(c.external_id)) = lower(v_fields->>'lookup_code'))
            AND (nullif(v_fields->>'lookup_email', '') IS NULL OR lower(trim(p.email)) = lower(v_fields->>'lookup_email'))
            AND (nullif(v_fields->>'lookup_name', '') IS NULL OR lower(trim(p.name)) = lower(v_fields->>'lookup_name')
              OR lower(trim(c.nickname)) = lower(v_fields->>'lookup_name'));
        IF coalesce(cardinality(v_matches), 0) = 0 THEN
          RAISE EXCEPTION 'Không tìm thấy HLV khớp với thông tin nhận diện. Hãy kiểm tra tên, mã hoặc email hiện tại.';
        ELSIF cardinality(v_matches) > 1 THEN
          RAISE EXCEPTION 'Có nhiều HLV trùng thông tin. Hãy bổ sung mã HLV hoặc email hiện tại.';
        END IF;

        v_coach_id := v_matches[1];
        IF v_coach_id = ANY(v_touched_coaches) THEN
          RAISE EXCEPTION 'HLV này đã có một dòng cập nhật trong cùng yêu cầu. Hãy gộp thông tin vào một dòng.';
        END IF;
        v_fields := jsonb_strip_nulls(v_fields - ARRAY['lookup_name', 'lookup_code', 'lookup_email']);
        IF v_fields = '{}'::jsonb OR v_fields - ARRAY['nickname','phone','level','membership_number','dob','gender','address','note','cccd'] <> '{}'::jsonb THEN
          RAISE EXCEPTION 'Cần ít nhất một thông tin hồ sơ HLV để cập nhật.';
        END IF;

        UPDATE public.coaches c SET
          nickname = coalesce(nullif(v_fields->>'nickname', ''), c.nickname),
          phone = coalesce(nullif(v_fields->>'phone', ''), c.phone),
          level = coalesce(nullif(v_fields->>'level', ''), c.level),
          membership_number = coalesce(nullif(v_fields->>'membership_number', ''), c.membership_number),
          dob = coalesce(nullif(v_fields->>'dob', ''), c.dob),
          gender = coalesce(nullif(v_fields->>'gender', ''), c.gender),
          address = coalesce(nullif(v_fields->>'address', ''), c.address),
          note = coalesce(nullif(v_fields->>'note', ''), c.note),
          cccd = coalesce(nullif(v_fields->>'cccd', ''), c.cccd),
          updated_at = now()
        WHERE c.id = v_coach_id AND c.organization_id = p_organization_id AND NOT (to_jsonb(c) @> v_fields)
        RETURNING true INTO v_written;
        v_touched_coaches := array_append(v_touched_coaches, v_coach_id);
        v_result := CASE WHEN v_written THEN jsonb_build_object('outcome', 'updated', 'detail', 'Đã cập nhật hồ sơ HLV.')
          ELSE jsonb_build_object('outcome', 'skipped', 'detail', 'Thông tin HLV đã khớp với yêu cầu.') END;
      ELSE
        RAISE EXCEPTION 'Không nhận diện được loại hồ sơ.';
      END IF;
    EXCEPTION
      WHEN raise_exception THEN v_result := jsonb_build_object('outcome', 'needs_input', 'detail', SQLERRM);
      WHEN unique_violation THEN v_result := jsonb_build_object('outcome', 'skipped', 'detail', 'Hồ sơ đã tồn tại.');
      WHEN invalid_datetime_format OR datetime_field_overflow THEN
        v_result := jsonb_build_object('outcome', 'needs_input', 'detail', 'Ngày sinh không hợp lệ.');
    END;

    v_results := v_results || jsonb_build_array(v_result || jsonb_build_object('label', v_label, 'source', v_source));
  END LOOP;

  INSERT INTO public.class_assistant_requests (organization_id, actor_id, request_id, results)
  VALUES (p_organization_id, v_actor, p_request_id, v_results);
  RETURN v_results;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_class_assistant_operations(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_class_assistant_operations(uuid, uuid, jsonb) TO authenticated;
