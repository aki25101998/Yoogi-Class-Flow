import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootUrl = new URL('../../', import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const candidate = new URL(`${specifier.slice(2)}.ts`, rootUrl);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(pathToFileURL(fileURLToPath(candidate)).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  deterministicUuid,
  formatTitleCase,
  isValidMonth,
  normalizeBirthDate,
  normalizeDateString,
  normalizePhone,
  normalizePlaceKey,
  normalizeTime,
  normalizeVietnameseDayOfWeek,
  validateBankSettingsInput,
} = await import('../../services/assistant/helpers.ts');
const {
  BLOCKED_TOOL_NAMES,
  createToolRegistry,
  hasPerm,
  isActiveCoach,
} = await import('../../services/assistant/tool-registry.ts');
const { runAssistantAgent, MAX_TOOL_ROUNDS } = await import('../../services/assistant/agent.ts');
const { generateWithTools } = await import('../../services/assistant/gemini.ts');

function makeCtx(overrides = {}) {
  return {
    organizationContext: {
      organization: { id: 'org-1', name: 'XLT', subscription_status: 'active' },
      membership: { role: 'assistant_coach', status: 'active' },
      permissions: [],
    },
    organizationId: 'org-1',
    authUserId: 'auth-1',
    profileId: 'prof-1',
    role: 'assistant_coach',
    permissions: [],
    coachId: 'coach-1',
    coachStatus: 'active',
    isAdminOrOwner: false,
    isOwner: false,
    supabase: {},
    ...overrides,
  };
}

test('formatTitleCase capitalizes Vietnamese words while preserving acronyms and codes', () => {
  assert.equal(formatTitleCase('ca sáng 4 tiết'), 'Ca Sáng 4 Tiết');
  assert.equal(formatTitleCase('  ca   sáng  4 tiết '), 'Ca Sáng 4 Tiết');
  assert.equal(formatTitleCase('nguyễn gia an'), 'Nguyễn Gia An');
  assert.equal(formatTitleCase('đặng thị thu thảo'), 'Đặng Thị Thu Thảo');
  assert.equal(formatTitleCase('NGUYỄN VĂN A'), 'Nguyễn Văn A');
  assert.equal(formatTitleCase('AGK quận 6'), 'AGK Quận 6');
  assert.equal(formatTitleCase('HLV minh'), 'HLV Minh');
  assert.equal(formatTitleCase('LỚP TAEKWONDO Q6'), 'Lớp Taekwondo Q6');
  assert.equal(formatTitleCase('đai vàng'), 'Đai Vàng');
  assert.equal(formatTitleCase('AGK'), 'AGK');
  assert.equal(formatTitleCase('bán võ phục (trẻ em)'), 'Bán Võ Phục (Trẻ Em)');
  assert.equal(formatTitleCase('trợ giảng & CSKH'), 'Trợ Giảng & CSKH');
});

test('normalizers parse Vietnamese days, times, dates, places, phones, and bank bins', () => {
  assert.equal(normalizeVietnameseDayOfWeek('Thứ 3'), 2);
  assert.equal(normalizeVietnameseDayOfWeek('t3'), 2);
  assert.equal(normalizeVietnameseDayOfWeek('CN'), 0);
  assert.equal(normalizeVietnameseDayOfWeek('Chủ nhật'), 0);
  assert.equal(normalizeVietnameseDayOfWeek('Thứ 7'), 6);
  assert.equal(normalizeVietnameseDayOfWeek('invalid'), null);

  assert.equal(normalizeTime('8h30'), '08:30');
  assert.equal(normalizeTime('10:30'), '10:30');
  assert.equal(normalizeTime('24:00'), null);
  assert.equal(normalizeDateString('15/09/2016'), '2016-09-15');
  assert.equal(normalizeDateString('31/02/2020'), null);
  assert.equal(normalizeBirthDate('1899-12-31'), null);
  assert.equal(isValidMonth('2026-12'), true);
  assert.equal(isValidMonth('2026-13'), false);

  assert.equal(normalizePlaceKey('Cơ sở AGK Quận 6'), 'agk quan 6');
  assert.equal(normalizePlaceKey('chi nhánh AGK quận 6'), 'agk quan 6');
  assert.equal(normalizePhone('090 123 4567'), '0901234567');
  assert.equal(normalizePhone('123'), null);
  assert.equal(deterministicUuid('a:0'), deterministicUuid('a:0'));
  assert.notEqual(deterministicUuid('a:0'), deterministicUuid('a:1'));

  const okBank = validateBankSettingsInput(
    { bank_bin: '970422', bank_account_number: '1234 5678 90', bank_account_name: 'nguyen van a' },
    bin => (bin === '970422' ? { shortName: 'MBBank', name: 'Ngân hàng Quân Đội' } : undefined),
  );
  assert.equal(okBank.valid, true);
  assert.equal(okBank.data.bank_account_number, '1234567890');
  assert.equal(okBank.data.bank_account_name, 'NGUYEN VAN A');
  assert.equal(
    validateBankSettingsInput(
      { bank_bin: '000000', bank_account_number: '1234567890', bank_account_name: 'A' },
      () => undefined,
    ).valid,
    false,
  );
});

test('tool registry blocks prohibited tools and filters declarations strictly by permissions', () => {
  for (const blocked of ['reset_organization_data', 'restore_organization_version', 'execute_sql']) {
    assert.ok(BLOCKED_TOOL_NAMES.has(blocked));
    assert.throws(() => createToolRegistry([{
      name: blocked,
      description: 'forbidden',
      parameters: { type: 'object', properties: {} },
      modules: ['settings'],
      authorize: () => true,
      resolveRisk: () => ({ mode: 'auto' }),
      execute: async () => ({ ok: true }),
    }]), /permanently blocked/);
  }

  const registry = createToolRegistry([
    {
      name: 'coach_check_in_out',
      description: 'check in',
      parameters: { type: 'object', properties: {} },
      modules: ['attendance'],
      authorize: ctx => isActiveCoach(ctx),
      resolveRisk: () => ({ mode: 'auto' }),
      execute: async () => ({ ok: true }),
    },
    {
      name: 'record_tuition_payment',
      description: 'pay tuition',
      parameters: { type: 'object', properties: {} },
      modules: ['tuition'],
      authorize: ctx => hasPerm(ctx, 'manage_tuition'),
      resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
      execute: async () => ({ ok: true }),
    },
    {
      name: 'activate_coach_payroll',
      description: 'owner only',
      parameters: { type: 'object', properties: {} },
      modules: ['payroll'],
      authorize: ctx => ctx.isOwner,
      resolveRisk: () => ({ mode: 'confirm', category: 'payroll' }),
      execute: async () => ({ ok: true }),
    },
  ]);

  assert.deepEqual(registry.getDeclarationsFor(makeCtx()).map(d => d.name), ['coach_check_in_out']);
  assert.deepEqual(
    registry.getDeclarationsFor(makeCtx({ permissions: ['manage_tuition'], coachId: null, coachStatus: null })).map(d => d.name),
    ['record_tuition_payment'],
  );
  assert.deepEqual(
    registry.getDeclarationsFor(makeCtx({ role: 'owner', isAdminOrOwner: true, isOwner: true })).map(d => d.name),
    ['coach_check_in_out', 'record_tuition_payment', 'activate_coach_payroll'],
  );
});

test('agent loop preserves thoughtSignature, mixes parallel auto + confirm calls, and guards side effects', async () => {
  const seenContents = [];
  let executedAuto = 0;
  let executedConfirm = 0;
  let queuedCount = 0;

  const registry = createToolRegistry([
    {
      name: 'create_venue',
      description: 'create venue',
      parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      modules: ['venues'],
      authorize: ctx => ctx.isAdminOrOwner,
      resolveRisk: () => ({ mode: 'auto' }),
      execute: async (_ctx, args) => {
        executedAuto++;
        return {
          ok: true,
          mutated: true,
          outcome: 'created',
          label: String(args.name),
          summary: `Đã tạo ${String(args.name)}`,
          entityRefs: [{ kind: 'venue', id: 'v-1', label: String(args.name) }],
          data: { id: 'v-1', name: args.name },
        };
      },
    },
    {
      name: 'delete_student',
      description: 'delete student',
      parameters: { type: 'object', properties: { student_id: { type: 'string' } }, required: ['student_id'] },
      modules: ['students'],
      authorize: ctx => ctx.isAdminOrOwner,
      resolveRisk: () => ({ mode: 'confirm', category: 'delete' }),
      execute: async () => {
        executedConfirm++;
        return { ok: true, mutated: true };
      },
    },
  ]);

  let turn = 0;
  const result = await runAssistantAgent({
    ctx: makeCtx({ role: 'owner', isAdminOrOwner: true, isOwner: true }),
    registry,
    requestId: 'req-1',
    message: 'Tạo cơ sở AGK quận 6 và xóa học viên',
    history: [],
    queueAction: async item => {
      queuedCount++;
      return {
        id: `act-${queuedCount}`,
        chatRequestId: item.chatRequestId,
        toolName: item.toolName,
        riskCategory: item.riskCategory,
        status: 'pending',
        preview: item.preview,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      };
    },
    callModel: async ({ contents }) => {
      seenContents.push(structuredClone(contents));
      turn++;
      if (turn === 1) {
        return {
          parts: [
            { functionCall: { id: 'c1', name: 'create_venue', args: { name: 'AGK quận 6' } }, thoughtSignature: 'sig-abc' },
            { functionCall: { id: 'c2', name: 'delete_student', args: { student_id: 's-1' } } },
          ],
          functionCalls: [
            { id: 'c1', name: 'create_venue', args: { name: 'AGK quận 6' } },
            { id: 'c2', name: 'delete_student', args: { student_id: 's-1' } },
          ],
          text: '',
          finishReason: 'STOP',
        };
      }
      return {
        parts: [{ text: 'Đã tạo cơ sở AGK quận 6. Mình đã tạo thẻ xác nhận xóa học viên.' }],
        functionCalls: [],
        text: 'Đã tạo cơ sở AGK quận 6. Mình đã tạo thẻ xác nhận xóa học viên.',
        finishReason: 'STOP',
      };
    },
  });

  assert.equal(executedAuto, 1);
  assert.equal(executedConfirm, 0, 'confirm tool must NEVER execute immediately');
  assert.equal(queuedCount, 1);
  assert.equal(result.sideEffectOccurred, true);
  assert.deepEqual(result.affectedModules, ['venues']);
  assert.equal(result.pendingActions.length, 1);
  assert.equal(result.entityRefs[0].id, 'v-1');

  // Verify raw thoughtSignature was echoed verbatim AND both functionResponses were grouped in one user turn.
  const secondContents = seenContents[1];
  assert.equal(secondContents[1].parts[0].thoughtSignature, 'sig-abc');
  assert.equal(secondContents[2].role, 'user');
  assert.equal(secondContents[2].parts.length, 2);
  assert.equal(secondContents[2].parts[1].functionResponse.response.queued_for_confirmation, true);
});

test('agent loop stops cleanly at MAX_TOOL_ROUNDS and returns partial result on error after side effect', async () => {
  const registry = createToolRegistry([
    {
      name: 'noop_read',
      description: 'read',
      parameters: { type: 'object', properties: {} },
      modules: ['venues'],
      authorize: () => true,
      resolveRisk: () => ({ mode: 'auto' }),
      execute: async () => ({ ok: true, data: { items: [] } }),
    },
    {
      name: 'queue_only',
      description: 'queue',
      parameters: { type: 'object', properties: {} },
      modules: ['tuition'],
      authorize: () => true,
      resolveRisk: () => ({ mode: 'confirm', category: 'finance' }),
      execute: async () => ({ ok: true, mutated: true }),
    },
  ]);

  let calls = 0;
  const bounded = await runAssistantAgent({
    ctx: makeCtx(),
    registry,
    requestId: 'req-loop',
    message: 'loop',
    history: [],
    queueAction: async () => { throw new Error('unused'); },
    callModel: async () => {
      calls++;
      return {
        parts: [{ functionCall: { name: 'noop_read', args: {} } }],
        functionCalls: [{ name: 'noop_read', args: {} }],
        text: '',
        finishReason: 'STOP',
      };
    },
  });
  assert.equal(calls, MAX_TOOL_ROUNDS);
  assert.match(bounded.message, /giới hạn bước/);

  let step = 0;
  const partial = await runAssistantAgent({
    ctx: makeCtx(),
    registry,
    requestId: 'req-partial',
    message: 'queue then crash',
    history: [],
    queueAction: async item => ({
      id: 'act-partial',
      chatRequestId: item.chatRequestId,
      toolName: item.toolName,
      riskCategory: item.riskCategory,
      status: 'pending',
      preview: item.preview,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    }),
    callModel: async () => {
      step++;
      if (step === 1) {
        return {
          parts: [{ functionCall: { name: 'queue_only', args: {} } }],
          functionCalls: [{ name: 'queue_only', args: {} }],
          text: '',
          finishReason: 'STOP',
        };
      }
      throw new Error('simulated Gemini outage');
    },
  });
  assert.equal(partial.sideEffectOccurred, true, 'queued confirm card counts as a side effect to avoid duplicate cards on retry');
  assert.equal(partial.pendingActions.length, 1);
  assert.match(partial.message, /gián đoạn/);
});

test('generateWithTools retries once on transient Gemini 503 overload', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  let attempts = 0;
  try {
    const result = await generateWithTools({
      systemInstruction: 'test',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      declarations: [],
      timeoutMs: 12_000,
      fetchImpl: async () => {
        attempts++;
        if (attempts === 1) {
          return new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE' } }), { status: 503 });
        }
        return new Response(JSON.stringify({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Xong!' }] } }],
        }), { status: 200 });
      },
    });
    assert.equal(attempts, 2);
    assert.equal(result.text, 'Xong!');
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
