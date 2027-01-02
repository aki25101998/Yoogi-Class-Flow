import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const rebuild = new URL('../rebuild/', import.meta.url);

test('the migration manifest rebuilds and records each coach independently', async () => {
  const manifest = await readFile(new URL('manifest.txt', rebuild), 'utf8');
  const entries = manifest.trim().split(/\r?\n/);
  const migrations = entries.filter(line => !line.startsWith('#'));
  const superseded = entries.flatMap(line => /^# superseded: (\S+\.sql)/.exec(line)?.[1] ?? []);
  const listedFiles = (await readdir(rebuild)).filter(file => file.endsWith('.sql')).sort();
  assert.deepEqual([...migrations, ...superseded].sort(), listedFiles);

  const db = new PGlite();
  try {
    // Supabase owns these roles and schemas. The fixtures are only for this in-memory test.
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb DEFAULT '{}'::jsonb);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      GRANT USAGE ON SCHEMA auth TO authenticated, anon;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
      CREATE TABLE storage.objects (bucket_id text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    `);

    for (const migration of migrations) {
      const sql = await readFile(new URL(migration, rebuild), 'utf8');
      try {
        await db.exec(sql);
      } catch (cause) {
        throw new Error(`Migration ${migration} failed: ${cause.message}`, { cause });
      }
    }

    const { rows } = await db.query(`
      SELECT to_regclass('public.class_sessions') IS NOT NULL AS sessions,
             to_regclass('public.session_coaches') IS NOT NULL AS assignments,
             to_regclass('public.payroll_payments') IS NOT NULL AS payments
    `);
    assert.deepEqual(rows, [{ sessions: true, assignments: true, payments: true }]);
    const { rows: relationHints } = await db.query(`SELECT conname FROM pg_constraint WHERE conrelid = 'public.class_sessions'::regclass
      AND conname IN ('teacher_salary_sessions_organization_id_coach_id_fkey', 'class_sessions_original_coach_id_fkey')`);
    assert.equal(relationHints.length, 2);

    const fixture = (await db.query(`
      WITH staff AS (
        INSERT INTO auth.users (id, email) VALUES
          (gen_random_uuid(), 'coach-a@example.invalid'),
          (gen_random_uuid(), 'coach-b@example.invalid'),
          (gen_random_uuid(), 'owner@example.invalid') RETURNING *
      )
      INSERT INTO public.profiles (auth_user_id, email, name)
      SELECT id, email, split_part(email, '@', 1) FROM staff RETURNING id, auth_user_id, name
    `)).rows;
    const owner = fixture.find(person => person.name === 'owner');
    const org = (await db.query(`INSERT INTO public.organizations (name, owner_id) VALUES ('Test studio', $1) RETURNING id`, [owner.id])).rows[0].id;
    const venue = (await db.query(`INSERT INTO public.venues (organization_id, name) VALUES ($1, 'Test venue') RETURNING id`, [org])).rows[0].id;
    const classId = (await db.query(`INSERT INTO public.venue_classes (organization_id, venue_id, name) VALUES ($1, $2, 'Test class') RETURNING id`, [org, venue])).rows[0].id;
    const coaches = [];
    for (const person of fixture) {
      const role = person.name === 'owner' ? 'owner' : 'assistant_coach';
      const member = (await db.query(`INSERT INTO public.organization_members (organization_id, user_id, role) VALUES ($1, $2, $3) RETURNING id`, [org, person.id, role])).rows[0].id;
      if (role === 'owner') continue;
      const coach = (await db.query(`INSERT INTO public.coaches (organization_id, organization_member_id) VALUES ($1, $2) RETURNING id`, [org, member])).rows[0].id;
      coaches.push({ coach, auth: person.auth_user_id });
    }
    const planned = (await db.query(`
      WITH slot AS (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') - interval '5 minutes' AS start_at)
      INSERT INTO public.schedules (organization_id, coach_id, venue_id, class_id, day_of_week, start_time, end_time)
      SELECT $1, $2, $3, $4, extract(dow FROM start_at)::integer, to_char(start_at, 'HH24:MI'),
             to_char(start_at + interval '1 hour', 'HH24:MI') FROM slot
      RETURNING id, day_of_week, start_time, end_time, (SELECT start_at::date::text FROM slot) AS date
    `, [org, coaches[0].coach, venue, classId])).rows[0];
    await db.query(`INSERT INTO public.schedule_coaches (organization_id, schedule_id, coach_id, role)
      VALUES ($1, $2, $3, 'HEAD_COACH'), ($1, $2, $4, 'ASSISTANT_COACH')`, [org, planned.id, coaches[0].coach, coaches[1].coach]);
    await db.query('UPDATE public.schedules SET effective_from = $2, effective_until = $2 WHERE id = $1', [planned.id, planned.date]);

    await db.exec('SET ROLE authenticated');
    const setActor = ({ auth }) => db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [auth]);
    const requestId = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
    const applyAssistant = async (operations, id = requestId) => (await db.query(
      'SELECT public.apply_class_assistant_operations($1, $2, $3::jsonb) AS result',
      [org, id, operations ? JSON.stringify(operations) : null],
    )).rows[0].result;
    const assistantOperations = [
      { kind: 'student', label: 'Học Viên Mới', fields: { name: 'Học Viên Mới', dob: '2016-09-15', class_name: 'Lớp Test class', parent_phone: '0901234567' } },
      { kind: 'coach', label: 'coach-a', fields: { lookup_email: 'coach-a@example.invalid', phone: '0987654321', nickname: 'HLV A' } },
      { kind: 'student', label: 'Thiếu Lớp', source: 'Students · dòng 3', fields: { name: 'Thiếu Lớp', dob: '2016-09-15', class_name: 'Lớp chưa có' } },
    ];
    await setActor(coaches[0]);
    await assert.rejects(applyAssistant(assistantOperations), /quyền quản trị/);
    await setActor({ auth: owner.auth_user_id });
    const assistantResults = await applyAssistant(assistantOperations);
    assert.deepEqual(assistantResults.map(row => row.outcome), ['created', 'updated', 'needs_input']);
    assert.deepEqual(await applyAssistant(null), assistantResults);
    const archiveChat = (actor = owner.auth_user_id) => db.query(`INSERT INTO public.class_assistant_chat
      (organization_id, actor_id, request_id, message, reply) VALUES ($1, $2, $3, 'Chat test', '{}')
      ON CONFLICT (organization_id, actor_id, request_id) DO NOTHING`, [org, actor, requestId]);
    await archiveChat();
    await archiveChat();
    assert.equal((await db.query('SELECT message FROM public.class_assistant_chat')).rows.length, 1);
    await assert.rejects(archiveChat(coaches[0].auth), /row-level security/);
    await setActor(coaches[0]);
    assert.deepEqual((await db.query('SELECT message FROM public.class_assistant_chat')).rows, []);
    assert.equal((await db.query('DELETE FROM public.class_assistant_chat')).affectedRows, 0);
    await setActor({ auth: owner.auth_user_id });
    assert.equal((await db.query('DELETE FROM public.class_assistant_chat')).affectedRows, 1);
    assert.deepEqual(await applyAssistant(null), assistantResults);
    const duplicateRequest = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
    assert.deepEqual((await applyAssistant(assistantOperations, duplicateRequest)).map(row => row.outcome), ['skipped', 'skipped', 'needs_input']);
    assert.deepEqual((await db.query(`SELECT s.name, s.parent_phone, cs.class_id FROM public.students s
      JOIN public.class_students cs ON cs.student_id = s.id WHERE s.organization_id = $1`, [org])).rows,
    [{ name: 'Học Viên Mới', parent_phone: '0901234567', class_id: classId }]);
    assert.deepEqual((await db.query('SELECT phone, nickname FROM public.coaches WHERE id = $1', [coaches[0].coach])).rows,
      [{ phone: '0987654321', nickname: 'HLV A' }]);

    const record = async (operation) => (await db.query(`SELECT public.record_coach_attendance($1, $2, $3, $4, NULL, $5) AS result`,
      [org, classId, planned.date, planned.id, operation])).rows[0].result;

    await setActor(coaches[0]);
    await assert.rejects(record('check_out'), /check-in trước/);
    const first = await record('check_in');
    assert.deepEqual(await record('check_in'), first);

    await setActor(coaches[1]);
    const second = await record('check_in');
    assert.equal(first.session_id, second.session_id);
    assert.ok(second.check_in_at);
    const finished = await record('check_out');
    assert.deepEqual(await record('check_out'), finished);
    assert.ok(finished.check_out_at);
    assert.deepEqual((await db.query(`SELECT coach_id FROM public.session_coaches WHERE session_id = $1`, [first.session_id])).rows,
      [{ coach_id: coaches[1].coach }]);

    await setActor(coaches[0]);
    assert.deepEqual(await record('check_in'), first);
    await assert.rejects(db.query('SELECT calculated_salary FROM public.class_sessions'), /permission denied/);
    await record('check_out');
    await db.exec('RESET ROLE');
    const events = (await db.query('SELECT event_type, count(*)::int AS count FROM public.coach_attendance_events GROUP BY event_type ORDER BY event_type')).rows;
    assert.deepEqual(events, [{ event_type: 'check_in', count: 2 }, { event_type: 'check_out', count: 2 }]);

    const month = planned.date.slice(0, 7);
    const assignments = (await db.query(`SELECT id, coach_id, revision FROM public.session_coaches WHERE session_id = $1`, [first.session_id])).rows;
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    await db.query('SELECT public.activate_coach_payroll($1, $2)', [org, month]);
    const allowance = (await db.query(`SELECT public.create_period_salary_adjustment($1, $2, $3,
      'ALLOWANCE', 50000, 'Travel allowance', NULL, gen_random_uuid()) AS id`, [org, month, coaches[0].coach])).rows[0];
    for (const assignment of assignments) {
      await db.query(`SELECT public.review_coach_attendance($1, $2, $3, 'approve', 'checked_in', NULL, NULL, NULL)`,
        [org, assignment.id, assignment.revision]);
    }
    await assert.rejects(db.query(`SELECT public.save_recurring_schedule($1, NULL, $2, $3, ARRAY[$4::integer],
      $5::time, $6::time, ARRAY[$7::uuid], NULL, NULL, false)`,
    [org, classId, venue, planned.day_of_week, planned.start_time, planned.end_time, coaches[0].coach]), /trùng giờ/);

    await db.query(`SELECT public.save_recurring_schedule($1, NULL, $2, $3, ARRAY[$4::integer],
      $5::time, $5::time + interval '1 hour', ARRAY[$6::uuid], $7, $7, false)`,
    [org, classId, venue, planned.day_of_week, planned.end_time, coaches[1].coach, planned.date]);

    const lines = assignments.map(assignment => ({
      kind: 'SESSION', coach_id: assignment.coach_id, assignment_id: assignment.id, label: 'Class', snapshot: {},
      amount: assignment.coach_id === coaches[0].coach ? 200_000 : 120_000,
      attendance_revision: 0, assignment_revision: assignment.revision + 1,
    }));
    lines.push({ kind: 'ADJUSTMENT', coach_id: coaches[0].coach, adjustment_id: allowance.id, label: 'Travel allowance', snapshot: {}, amount: 50_000 });
    await db.exec('RESET ROLE; SET ROLE service_role;');
    await db.query('SELECT public.store_coach_payroll_draft($1, $2, $3, $4::jsonb)', [org, month, owner.id, JSON.stringify(lines)]);
    await db.exec('RESET ROLE; SET ROLE authenticated;');
    await assert.rejects(db.query('SELECT public.close_coach_payroll_period($1, $2)', [org, month]), /Còn ca theo lịch/);
    await db.exec('RESET ROLE');
    await db.query(`UPDATE public.schedules SET status = 'inactive' WHERE organization_id = $1 AND id <> $2`, [org, planned.id]);
    await db.exec('SET ROLE authenticated');
    const periodId = (await db.query('SELECT public.close_coach_payroll_period($1, $2) AS id', [org, month])).rows[0].id;

    const pay = async (coach) => (await db.query("SELECT public.disburse_coach_payroll($1, $2, $3, 'Bank receipt') AS result", [org, month, coach])).rows[0].result;
    const firstPayment = await pay(coaches[0].coach);
    assert.equal(firstPayment.amount, 250_000);
    assert.deepEqual(await pay(coaches[0].coach), firstPayment);
    assert.equal((await pay(coaches[1].coach)).amount, 120_000);
    assert.deepEqual((await db.query('SELECT public.reconcile_coach_payroll($1, $2) AS result', [org, periodId])).rows[0].result,
      { recorded: 370_000, ledger: 370_000, discrepancies: 0 });

    await setActor(coaches[1]);
    const ownLines = (await db.query('SELECT amount::int, paid FROM public.read_my_coach_payroll($1)', [org])).rows;
    assert.deepEqual(ownLines, [{ amount: 120_000, paid: true }]);
    await db.exec('RESET ROLE');
    const reconciliation = (await db.query(`
      SELECT (SELECT sum(amount)::int FROM public.coach_payroll_lines) AS lines,
        (SELECT sum(amount)::int FROM public.payroll_payments) AS payments,
        (SELECT sum(amount)::int FROM public.finance_transactions WHERE source_type = 'PAYROLL_PAYMENT') AS ledger,
        (SELECT count(*)::int FROM public.payroll_payments) AS receipts
    `)).rows[0];
    assert.deepEqual(reconciliation, { lines: 370_000, payments: 370_000, ledger: 370_000, receipts: 2 });

    const extraDate = (await db.query(`SELECT ((date_trunc('month', $1::date::timestamp) + interval '1 month')::date + n)::text AS date
      FROM generate_series(0, 6) n WHERE extract(dow FROM (date_trunc('month', $1::date::timestamp) + interval '1 month')::date + n)
        NOT IN ($2::integer, ($2::integer + 1) % 7) ORDER BY n LIMIT 1`, [planned.date, planned.day_of_week])).rows[0].date;
    const requestIds = (await db.query('SELECT gen_random_uuid() AS first, gen_random_uuid() AS second')).rows[0];
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    const extra = async (request, previous, from, until) => (await db.query(`
      SELECT public.create_extra_class_occurrence($1, $2, $3, $4, $5, ARRAY[$6::uuid], $7, 'Test rescheduling', $8, NULL, $9) AS id
    `, [org, classId, extraDate, from, until, coaches[0].coach, request, previous ? extraDate : null, previous])).rows[0].id;
    const extraId = await extra(requestIds.first, null, '10:00', '11:00');
    assert.equal(await extra(requestIds.first, null, '10:00', '11:00'), extraId);
    const movedId = await extra(requestIds.second, extraId, '11:00', '12:00');
    assert.notEqual(extraId, movedId);
    await db.exec('RESET ROLE');
    assert.deepEqual((await db.query('SELECT status, rescheduled_from_id FROM public.class_sessions WHERE id = $1', [movedId])).rows[0],
      { status: 'scheduled', rescheduled_from_id: extraId });
    assert.deepEqual((await db.query('SELECT status FROM public.class_sessions WHERE id = $1', [extraId])).rows[0], { status: 'cancelled' });

    // Verify reset_organization_data wipes all operational data atomically (including salary_rule_tiers
    // with the production audit trigger attached, coach payroll rows, and version_history.created_by),
    // preserves the owner and other organizations, and rejects non-admin callers.
    assert.equal(
      (await db.query(`SELECT to_regprocedure('public.reset_organization_data_before_coach_payroll(uuid)') AS fn`)).rows[0].fn,
      null,
    );
    await db.exec(`
      DROP TRIGGER IF EXISTS audit_trigger ON public.salary_rule_tiers;
      CREATE TRIGGER audit_trigger AFTER INSERT OR UPDATE OR DELETE ON public.salary_rule_tiers
      FOR EACH ROW EXECUTE FUNCTION public.capture_version_history();
    `);
    const otherOrg = (await db.query(`INSERT INTO public.organizations (name, owner_id) VALUES ('Other studio', $1) RETURNING id`, [owner.id])).rows[0].id;
    await db.query(`INSERT INTO public.organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner')`, [otherOrg, owner.id]);
    await db.query(`INSERT INTO public.venues (organization_id, name) VALUES ($1, 'Other venue')`, [otherOrg]);
    const ruleId = (await db.query(`
      INSERT INTO public.salary_rules (organization_id, name, calculation_type, scope_type, amount)
      VALUES ($1, 'Tiered rule', 'TIERED_STUDENT_COUNT', 'ORGANIZATION', 100000) RETURNING id
    `, [org])).rows[0].id;
    await db.query(`SELECT set_config('app.disable_audit', 'true', false)`);
    await db.query(`INSERT INTO public.salary_rule_tiers (rule_id, min_students, max_students, amount) VALUES ($1, 1, 10, 150000)`, [ruleId]);
    await db.query(`SELECT set_config('app.disable_audit', '', false)`);

    // Add owner coach row so we verify owner coach preservation alongside non-owner deletion.
    const ownerMemberId = (await db.query(`SELECT id FROM public.organization_members WHERE organization_id = $1 AND user_id = $2`, [org, owner.id])).rows[0].id;
    const ownerCoachId = (await db.query(`INSERT INTO public.coaches (organization_id, organization_member_id) VALUES ($1, $2) RETURNING id`, [org, ownerMemberId])).rows[0].id;

    // Non-admin coach must be rejected.
    await db.exec('SET ROLE authenticated');
    await setActor(coaches[0]);
    const denied = (await db.query('SELECT public.reset_organization_data($1) AS result', [org])).rows[0].result;
    assert.equal(denied.success, false);

    // Owner reset rolls back coach_payroll_lines/disbursements atomically on failure.
    await db.exec('RESET ROLE');
    await db.exec(`
      CREATE FUNCTION public.fail_reset_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated failure'; END; $$;
      CREATE TRIGGER fail_reset_test BEFORE DELETE ON public.salary_rules
      FOR EACH ROW EXECUTE FUNCTION public.fail_reset_test();
    `);
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    const rolledBack = (await db.query('SELECT public.reset_organization_data($1) AS result', [org])).rows[0].result;
    assert.equal(rolledBack.success, false);
    await db.exec('RESET ROLE');
    assert.equal((await db.query('SELECT count(*)::int AS c FROM public.coach_payroll_lines WHERE organization_id = $1', [org])).rows[0].c, 3);
    assert.equal((await db.query('SELECT count(*)::int AS c FROM public.coach_payroll_disbursements WHERE organization_id = $1', [org])).rows[0].c, 2);
    await db.exec('DROP TRIGGER fail_reset_test ON public.salary_rules; DROP FUNCTION public.fail_reset_test();');

    // Successful owner reset clears all operational rows and records version_history.created_by = owner profile id.
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    const resetResult = (await db.query('SELECT public.reset_organization_data($1) AS result', [org])).rows[0].result;
    assert.equal(resetResult.success, true, resetResult.error);

    await db.exec('RESET ROLE');
    for (const table of [
      'coach_payroll_disbursements', 'coach_payroll_lines', 'coach_attendance_events',
      'student_session_attendance', 'session_coaches', 'attendance', 'student_attendance',
      'class_sessions', 'schedule_coaches', 'schedules', 'tuition', 'payroll_payment_sessions',
      'payroll_payments', 'finance_transactions', 'salary_adjustments', 'payroll_periods',
      'salary_profiles', 'salary_rules', 'salary_audit_logs', 'teacher_salaries',
      'class_students', 'students', 'class_coaches', 'venue_classes', 'venues',
      'organization_belts', 'organization_invitations',
    ]) {
      const count = (await db.query(`SELECT count(*)::int AS c FROM public.${table} WHERE organization_id = $1`, [org])).rows[0].c;
      assert.equal(count, 0, `Expected ${table} to be empty after reset`);
    }
    assert.equal((await db.query('SELECT count(*)::int AS c FROM public.salary_rule_tiers WHERE rule_id = $1', [ruleId])).rows[0].c, 0);
    assert.deepEqual((await db.query('SELECT id FROM public.coaches WHERE organization_id = $1', [org])).rows, [{ id: ownerCoachId }]);
    assert.deepEqual((await db.query('SELECT id FROM public.organization_members WHERE organization_id = $1', [org])).rows, [{ id: ownerMemberId }]);
    assert.equal((await db.query('SELECT count(*)::int AS c FROM public.venues WHERE organization_id = $1', [otherOrg])).rows[0].c, 1);
    const resetHistory = (await db.query(
      `SELECT action_type, created_by FROM public.version_history WHERE organization_id = $1 AND action_type = 'RESTORE'`,
      [org],
    )).rows;
    assert.deepEqual(resetHistory, [{ action_type: 'RESTORE', created_by: owner.id }]);

    // Verify 054_assistant_full_management.sql RLS, service_role-only RPCs, self-review block, and atomic helpers.
    const assistantCoachAuth = coaches[0].auth;
    const otherCoachAuth = coaches[1].auth;
    const coachMember = (await db.query(`INSERT INTO public.organization_members (organization_id, user_id, role, permissions)
      VALUES ($1, (SELECT id FROM public.profiles WHERE auth_user_id = $2), 'head_coach', '["manage_attendance"]'::jsonb) RETURNING id`,
      [otherOrg, assistantCoachAuth])).rows[0].id;
    const coachInOther = (await db.query(`INSERT INTO public.coaches (organization_id, organization_member_id, status)
      VALUES ($1, $2, 'active') RETURNING id`, [otherOrg, coachMember])).rows[0].id;
    const secondMember = (await db.query(`INSERT INTO public.organization_members (organization_id, user_id, role)
      VALUES ($1, (SELECT id FROM public.profiles WHERE auth_user_id = $2), 'assistant_coach') RETURNING id`,
      [otherOrg, otherCoachAuth])).rows[0].id;
    const coachTwoInOther = (await db.query(`INSERT INTO public.coaches (organization_id, organization_member_id, status)
      VALUES ($1, $2, 'active') RETURNING id`, [otherOrg, secondMember])).rows[0].id;

    // 1. Coaches can read/insert/delete only their own class_assistant_chat rows in an active org.
    const chatReqA = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: assistantCoachAuth });
    await db.query(`INSERT INTO public.class_assistant_chat (organization_id, actor_id, request_id, message, reply)
      VALUES ($1, $2, $3, 'Coach chat', '{}')`, [otherOrg, assistantCoachAuth, chatReqA]);
    assert.equal((await db.query('SELECT message FROM public.class_assistant_chat WHERE organization_id = $1', [otherOrg])).rows.length, 1);
    await setActor({ auth: otherCoachAuth });
    assert.equal((await db.query('SELECT message FROM public.class_assistant_chat WHERE organization_id = $1', [otherOrg])).rows.length, 0);
    assert.equal((await db.query('DELETE FROM public.class_assistant_chat WHERE request_id = $1', [chatReqA])).affectedRows, 0);

    // 2. authenticated cannot write assistant_pending_actions/assistant_request_runs or call service_role RPCs.
    await setActor({ auth: assistantCoachAuth });
    await assert.rejects(db.query(`INSERT INTO public.assistant_pending_actions
      (organization_id, actor_id, chat_request_id, tool_name, args, preview, risk_category)
      VALUES ($1, $2, $3, 'delete_student', '{}', '{}', 'delete')`, [otherOrg, assistantCoachAuth, chatReqA]), /permission denied/);
    await assert.rejects(db.query(`SELECT public.claim_assistant_request_run($1, $2, $3)`,
      [otherOrg, assistantCoachAuth, chatReqA]), /permission denied/);
    await assert.rejects(db.query(`SELECT public.create_assistant_pending_action($1, $2, $3, 'delete_student', '{}', '{}', 'delete')`,
      [otherOrg, assistantCoachAuth, chatReqA]), /permission denied/);

    // 3. service_role RPCs enforce atomic claims, expiry, cancel-vs-executing, and failed->running updated_at.
    await db.exec('RESET ROLE; SET ROLE service_role;');
    const runReq = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
    assert.deepEqual((await db.query('SELECT public.claim_assistant_request_run($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, runReq])).rows[0].r, { state: 'claimed' });
    assert.deepEqual((await db.query('SELECT public.claim_assistant_request_run($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, runReq])).rows[0].r, { state: 'running' });
    await db.query(`SELECT public.complete_assistant_request_run($1, $2, $3, 'failed', NULL)`, [otherOrg, assistantCoachAuth, runReq]);
    await db.exec('RESET ROLE');
    await db.query(`UPDATE public.assistant_request_runs SET updated_at = now() - interval '5 minutes' WHERE request_id = $1`, [runReq]);
    await db.exec('SET ROLE service_role');
    assert.deepEqual((await db.query('SELECT public.claim_assistant_request_run($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, runReq])).rows[0].r, { state: 'claimed' });
    await db.exec('RESET ROLE');
    const refreshedAge = (await db.query(`SELECT extract(epoch FROM (now() - updated_at))::int AS age FROM public.assistant_request_runs WHERE request_id = $1`, [runReq])).rows[0].age;
    assert.ok(refreshedAge < 10, `Expected updated_at refreshed on failed->running, got age=${refreshedAge}`);
    await db.exec('SET ROLE service_role');
    await db.query(`SELECT public.complete_assistant_request_run($1, $2, $3, 'completed', '{"message":"ok"}'::jsonb)`, [otherOrg, assistantCoachAuth, runReq]);
    assert.equal((await db.query('SELECT public.claim_assistant_request_run($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, runReq])).rows[0].r.state, 'completed');

    const createdAction = (await db.query(`SELECT (public.create_assistant_pending_action(
      $1, $2, $3, 'delete_student', '{"student_id":"x"}'::jsonb, '{"title":"Xóa"}'::jsonb, 'delete')).id AS id`,
      [otherOrg, assistantCoachAuth, chatReqA])).rows[0].id;
    assert.equal((await db.query('SELECT public.claim_assistant_pending_action($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, createdAction])).rows[0].r.state, 'claimed');
    assert.equal((await db.query('SELECT public.claim_assistant_pending_action($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, createdAction])).rows[0].r.state, 'conflict');
    assert.equal((await db.query('SELECT public.cancel_assistant_pending_action($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, createdAction])).rows[0].r.state, 'conflict');
    await db.query(`SELECT public.resolve_assistant_pending_action($1, $2, $3, 'confirmed', 'Done', NULL)`, [otherOrg, assistantCoachAuth, createdAction]);

    const expiredAction = (await db.query(`SELECT (public.create_assistant_pending_action(
      $1, $2, $3, 'delete_student', '{}'::jsonb, '{}'::jsonb, 'delete')).id AS id`,
      [otherOrg, assistantCoachAuth, chatReqA])).rows[0].id;
    await db.exec('RESET ROLE');
    await db.query(`UPDATE public.assistant_pending_actions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [expiredAction]);
    await db.exec('SET ROLE service_role');
    assert.equal((await db.query('SELECT public.claim_assistant_pending_action($1, $2, $3) AS r', [otherOrg, assistantCoachAuth, expiredAction])).rows[0].r.state, 'expired');

    // Coach can SELECT own pending action (not other user's).
    await db.exec('RESET ROLE; SET ROLE authenticated;');
    await setActor({ auth: assistantCoachAuth });
    assert.equal((await db.query('SELECT id FROM public.assistant_pending_actions WHERE id = $1', [createdAction])).rows.length, 1);
    await setActor({ auth: otherCoachAuth });
    assert.equal((await db.query('SELECT id FROM public.assistant_pending_actions WHERE id = $1', [createdAction])).rows.length, 0);

    // 4. Suspended org blocks class_assistant_chat & assistant_pending_actions reads.
    await db.exec('RESET ROLE');
    await db.query(`UPDATE public.organizations SET subscription_status = 'suspended' WHERE id = $1`, [otherOrg]);
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: assistantCoachAuth });
    assert.equal((await db.query('SELECT message FROM public.class_assistant_chat WHERE organization_id = $1', [otherOrg])).rows.length, 0);
    await db.exec('RESET ROLE');
    await db.query(`UPDATE public.organizations SET subscription_status = 'active' WHERE id = $1`, [otherOrg]);

    // 5. review_coach_attendance blocks non-admin head_coach self-review.
    const otherVenue = (await db.query(`SELECT id FROM public.venues WHERE organization_id = $1 LIMIT 1`, [otherOrg])).rows[0].id;
    const otherClass = (await db.query(`INSERT INTO public.venue_classes (organization_id, venue_id, name, status)
      VALUES ($1, $2, 'Other class', 'active') RETURNING id`, [otherOrg, otherVenue])).rows[0].id;
    const selfSession = (await db.query(`INSERT INTO public.class_sessions (organization_id, class_id, coach_id, date, start_time, end_time, status)
      VALUES ($1, $2, $3, '2026-12-01', '08:00', '09:00', 'checked_in') RETURNING id`, [otherOrg, otherClass, coachInOther])).rows[0].id;
    const selfAssign = (await db.query(`INSERT INTO public.session_coaches (organization_id, session_id, coach_id, status, check_in_at, check_out_at)
      VALUES ($1, $2, $3, 'checked_in', '2026-12-01T01:00:00Z', '2026-12-01T02:00:00Z') RETURNING id, revision`, [otherOrg, selfSession, coachInOther])).rows[0];
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: assistantCoachAuth });
    await assert.rejects(db.query(`SELECT public.review_coach_attendance($1, $2, $3, 'approve', 'checked_in', NULL, NULL, 'Self')`,
      [otherOrg, selfAssign.id, selfAssign.revision]), /tự duyệt/);

    // 6. Atomic helpers: swap_class_head_coach, reorder_organization_belt, reset_finance_categories_to_default.
    await db.exec('RESET ROLE');
    await db.query(`INSERT INTO public.class_coaches (organization_id, class_id, coach_id, role)
      VALUES ($1, $2, $3, 'HEAD_COACH'), ($1, $2, $4, 'ASSISTANT_COACH')`, [otherOrg, otherClass, coachInOther, coachTwoInOther]);
    const beltA = (await db.query(`INSERT INTO public.organization_belts (organization_id, name, display_order) VALUES ($1, 'White', 1) RETURNING id`, [otherOrg])).rows[0].id;
    const beltB = (await db.query(`INSERT INTO public.organization_belts (organization_id, name, display_order) VALUES ($1, 'Yellow', 2) RETURNING id`, [otherOrg])).rows[0].id;
    const beltC = (await db.query(`INSERT INTO public.organization_belts (organization_id, name, display_order) VALUES ($1, 'Green', 3) RETURNING id`, [otherOrg])).rows[0].id;
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    await db.query(`SELECT public.swap_class_head_coach($1, $2, $3)`, [otherOrg, otherClass, coachTwoInOther]);
    const rolesAfterSwap = (await db.query(`SELECT coach_id, role FROM public.class_coaches WHERE class_id = $1 ORDER BY role`, [otherClass])).rows;
    assert.deepEqual(rolesAfterSwap, [{ coach_id: coachInOther, role: 'ASSISTANT_COACH' }, { coach_id: coachTwoInOther, role: 'HEAD_COACH' }]);
    await db.query(`SELECT public.reorder_organization_belt($1, $2, 1)`, [otherOrg, beltC]);
    assert.deepEqual((await db.query(`SELECT id FROM public.organization_belts WHERE organization_id = $1 ORDER BY display_order`, [otherOrg])).rows.map(r => r.id),
      [beltC, beltA, beltB]);
    await db.query(`SELECT public.reset_finance_categories_to_default($1)`, [otherOrg]);
    assert.ok((await db.query(`SELECT count(*)::int AS c FROM public.finance_categories WHERE organization_id = $1`, [otherOrg])).rows[0].c > 0);

    // Verify 055_create_coach_profile_rpc.sql: admin creates coach without email, dedupes by name,
    // blocks non-admin callers, and rejects silently claiming an existing profile from another org.
    await setActor({ auth: assistantCoachAuth });
    await assert.rejects(
      db.query(`SELECT public.create_coach_profile($1, 'Trương Hải Đăng')`, [otherOrg]),
      /Quản trị viên hoặc Chủ sở hữu/,
    );
    await setActor({ auth: owner.auth_user_id });
    const createdCoach = (await db.query(
      `SELECT public.create_coach_profile($1, 'Trương Hải Đăng', 'assistant_coach', NULL, '0909123456') AS r`,
      [otherOrg],
    )).rows[0].r;
    assert.equal(createdCoach.created, true);
    assert.equal(createdCoach.already_exists, false);
    assert.equal(createdCoach.name, 'Trương Hải Đăng');
    assert.equal(createdCoach.email, null);
    assert.equal(createdCoach.role, 'assistant_coach');
    assert.ok(createdCoach.coach_id);

    const dupCoach = (await db.query(
      `SELECT public.create_coach_profile($1, '  trương   hải đăng ') AS r`,
      [otherOrg],
    )).rows[0].r;
    assert.equal(dupCoach.created, false);
    assert.equal(dupCoach.already_exists, true);
    assert.equal(dupCoach.coach_id, createdCoach.coach_id);

    await db.exec('RESET ROLE');
    await db.query(`INSERT INTO public.profiles (email, name) VALUES ('external-coach@example.invalid', 'External Coach')`);
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    await assert.rejects(
      db.query(`SELECT public.create_coach_profile($1, 'External Coach', 'assistant_coach', 'external-coach@example.invalid')`, [otherOrg]),
      /đã tồn tại|mời thành viên/i,
    );
    const sameOrgEmail = (await db.query(
      `SELECT public.create_coach_profile($1, 'Owner Coach', 'head_coach', 'owner@example.invalid') AS r`,
      [org],
    )).rows[0].r;
    assert.equal(sameOrgEmail.already_exists, true);

    // Verify 056_link_coach_invitation.sql: accepting an invite with target_coach_id links auth.users
    // directly onto the existing placeholder coach profile (Case A: brand-new user) and repoints an
    // existing multi-workspace user cleanly without creating duplicate coach records (Case B).
    await db.exec('RESET ROLE');
    const newAuthId = (await db.query(
      `INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'hai.dang@example.invalid') RETURNING id`,
    )).rows[0].id;
    const inviteA = (await db.query(
      `INSERT INTO public.organization_invitations (organization_id, email, role, invited_by, status, target_coach_id, expires_at)
       VALUES ($1, 'hai.dang@example.invalid', 'assistant_coach', $2, 'pending', $3, now() + interval '7 days') RETURNING id`,
      [otherOrg, owner.id, createdCoach.coach_id],
    )).rows[0].id;
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: newAuthId });
    const acceptA = (await db.query(`SELECT public.accept_invitation($1) AS r`, [inviteA])).rows[0].r;
    assert.equal(acceptA.success, true, acceptA.error);
    assert.equal(acceptA.coach_id, createdCoach.coach_id);
    assert.equal(acceptA.linked, true);
    await db.exec('RESET ROLE');
    const linkedProfileA = (await db.query(
      `SELECT p.auth_user_id, p.email FROM public.coaches c
       JOIN public.organization_members m ON m.id = c.organization_member_id
       JOIN public.profiles p ON p.id = m.user_id WHERE c.id = $1`,
      [createdCoach.coach_id],
    )).rows[0];
    assert.deepEqual(linkedProfileA, { auth_user_id: newAuthId, email: 'hai.dang@example.invalid' });

    // Case B: existing auth user from org joins otherOrg by taking over a placeholder coach profile.
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    const placeholderB = (await db.query(
      `SELECT public.create_coach_profile($1, 'Multi Org Coach', 'head_coach') AS r`,
      [otherOrg],
    )).rows[0].r;
    await db.exec('RESET ROLE');
    const existingAuthId = (await db.query(
      `INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'multi@example.invalid') RETURNING id`,
    )).rows[0].id;
    await db.query(
      `INSERT INTO public.profiles (auth_user_id, email, name) VALUES ($1, 'multi@example.invalid', 'Multi Existing')`,
      [existingAuthId],
    );
    const inviteB = (await db.query(
      `INSERT INTO public.organization_invitations (organization_id, email, role, invited_by, status, target_coach_id, expires_at)
       VALUES ($1, 'multi@example.invalid', 'head_coach', $2, 'pending', $3, now() + interval '7 days') RETURNING id`,
      [otherOrg, owner.id, placeholderB.coach_id],
    )).rows[0].id;
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: existingAuthId });
    const acceptB = (await db.query(`SELECT public.accept_invitation($1) AS r`, [inviteB])).rows[0].r;
    assert.equal(acceptB.success, true, acceptB.error);
    assert.equal(acceptB.coach_id, placeholderB.coach_id);
    assert.equal(acceptB.linked, true);
    await db.exec('RESET ROLE');
    const coachesNamedMulti = (await db.query(
      `SELECT count(*)::int AS c FROM public.coaches WHERE organization_id = $1 AND id = $2`,
      [otherOrg, placeholderB.coach_id],
    )).rows[0].c;
    assert.equal(coachesNamedMulti, 1);

    // Verify 057_student_nickname_and_excel_import.sql: imports nickname and resolves belt_name
    // both by exact name and numeric level ("8" -> "(Cấp 8)"), rejecting unknown belts cleanly.
    const nextOrder = (await db.query(
      `SELECT COALESCE(MAX(display_order), 0)::int + 1 AS n FROM public.organization_belts WHERE organization_id = $1`,
      [otherOrg],
    )).rows[0].n;
    await db.query(
      `INSERT INTO public.organization_belts (organization_id, name, display_order)
       VALUES ($1, 'Đai trắng 3 gạch (Cấp 8)', $2), ($1, 'Đai vàng (Cấp 7)', $3)`,
      [otherOrg, nextOrder, nextOrder + 1],
    );
    await db.exec('SET ROLE authenticated');
    await setActor({ auth: owner.auth_user_id });
    const importRes = (await db.query(
      `SELECT public.import_students_batch($1, $2::jsonb, 'Test import') AS r`,
      [otherOrg, JSON.stringify([
        { name: 'Trần Khôi Nguyên', nickname: 'Sóc', gender: 'Nam', dob: '2019-01-15', belt_name: '8', venue_name: 'Other venue' },
        { name: 'Nguyễn Ngọc Nam Phương', nickname: 'Suri', gender: 'Nữ', dob: '2020-03-17', belt_name: 'Đai vàng (Cấp 7)', venue_name: 'Other venue' },
      ])],
    )).rows[0].r;
    assert.equal(importRes.success, true, importRes.error);
    assert.equal(importRes.count, 2);

    const badBeltRes = (await db.query(
      `SELECT public.import_students_batch($1, $2::jsonb, 'Bad belt') AS r`,
      [otherOrg, JSON.stringify([
        { name: 'Invalid Belt', dob: '2020-01-01', belt_name: 'Đai tím không tồn tại', venue_name: 'Other venue' },
      ])],
    )).rows[0].r;
    assert.equal(badBeltRes.success, false);
    assert.match(badBeltRes.error, /cấp đai/i);

    await db.exec('RESET ROLE');
    const importedRows = (await db.query(
      `SELECT s.name, s.nickname, b.name AS belt_name FROM public.students s
       LEFT JOIN public.organization_belts b ON b.id = s.current_belt_id
       WHERE s.organization_id = $1 ORDER BY s.name`,
      [otherOrg],
    )).rows;
    assert.deepEqual(importedRows, [
      { name: 'Nguyễn Ngọc Nam Phương', nickname: 'Suri', belt_name: 'Đai vàng (Cấp 7)' },
      { name: 'Trần Khôi Nguyên', nickname: 'Sóc', belt_name: 'Đai trắng 3 gạch (Cấp 8)' },
    ]);
  } finally {
    await db.close();
  }
});
