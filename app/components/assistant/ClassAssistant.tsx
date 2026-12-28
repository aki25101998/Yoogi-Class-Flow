'use client';

import Image from 'next/image';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collectQueryPrefixes } from '@/services/assistant/invalidation';
import {
  ASSISTANT_FILE_LIMIT,
  ASSISTANT_HISTORY_MS,
  ASSISTANT_MESSAGE_LIMIT,
  ASSISTANT_ROW_LIMIT,
  type AssistantChatTurn,
  type AssistantModule,
  type AssistantOperation,
  type AssistantPendingAction,
  type AssistantReply,
  type AssistantResult,
  type AssistantRiskCategory,
} from '@/types/class-assistant';
import styles from './ClassAssistant.module.css';

const outcomeLabels: Record<AssistantResult['outcome'], string> = {
  created: 'Đã thêm',
  updated: 'Đã cập nhật',
  skipped: 'Đã có',
  needs_input: 'Cần bổ sung',
  deleted: 'Đã xóa',
  queued: 'Chờ xác nhận',
};

const riskLabels: Record<AssistantRiskCategory, { label: string; icon: string }> = {
  delete: { label: 'Xóa', icon: 'delete_outline' },
  finance: { label: 'Tài chính', icon: 'payments' },
  payroll: { label: 'Lương', icon: 'account_balance_wallet' },
  permission: { label: 'Phân quyền', icon: 'admin_panel_settings' },
  attendance_review: { label: 'Chấm công', icon: 'fact_check' },
  bulk: { label: 'Hàng loạt', icon: 'layers' },
  settings: { label: 'Cài đặt', icon: 'settings' },
};

const statusLabels: Record<AssistantPendingAction['status'], string> = {
  pending: 'Chờ xác nhận',
  executing: 'Đang thực hiện…',
  confirmed: 'Đã thực hiện',
  cancelled: 'Đã hủy',
  expired: 'Đã hết hạn',
  failed: 'Thất bại',
};

const emptyHistory: AssistantChatTurn[] = [];
const defaultTimezone = 'Asia/Ho_Chi_Minh';
const dayFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: defaultTimezone });
const clockFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: defaultTimezone });
const dateTimeFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: defaultTimezone });

type ChatRequest = {
  id: string;
  sentAt: string;
  message: string;
  file: File | null;
  pending: AssistantOperation[];
};

type ActiveRequest = { request: ChatRequest; error?: string; canRetry?: boolean };

function Icon({ name }: { name: string }) {
  return <span className="material-icons-round" aria-hidden="true">{name}</span>;
}

function YoogiAvatar() {
  return <Image src="/icon.png" width={32} height={32} alt="" className={styles.yoogiAvatar} />;
}

function formatTimestamp(timestamp: string, today: string) {
  const date = new Date(timestamp);
  return dayFormat.format(date) === today ? clockFormat.format(date) : dateTimeFormat.format(date);
}

function UserBubble({ message, fileName, initial }: { message: string; fileName: string | null; initial: string }) {
  return (
    <div className={styles.userRow} aria-label="Bạn">
      <div className={styles.userBubble}>
        {fileName && <div className={styles.attachment}><Icon name="table_view" />{fileName}</div>}
        {message && <p>{message}</p>}
      </div>
      <span className={styles.userAvatar} aria-hidden="true">{initial}</span>
    </div>
  );
}

function ResultsCard({ results }: { results: AssistantResult[] }) {
  const rows = (
    <ul>
      {results.map((item, index) => (
        <li key={index}>
          <strong>{item.label}</strong>
          <span data-outcome={item.outcome}>{outcomeLabels[item.outcome]}</span>
          {item.source && <small>{item.source}</small>}
          <p>{item.detail}</p>
        </li>
      ))}
    </ul>
  );

  return results.length > 3 ? (
    <details className={styles.results}>
      <summary>Xem {results.length} kết quả</summary>
      {rows}
    </details>
  ) : <div className={styles.results}>{rows}</div>;
}

function ConfirmationCard({
  action,
  busy,
  onDecide,
}: {
  action: AssistantPendingAction;
  busy: boolean;
  onDecide: (actionId: string, decision: 'confirm' | 'cancel') => void;
}) {
  const risk = riskLabels[action.riskCategory] ?? { label: 'Xác nhận', icon: 'shield' };
  const isPending = action.status === 'pending';
  const isExecuting = action.status === 'executing' || busy;
  const isDanger = action.riskCategory === 'delete';

  return (
    <div className={styles.confirmCard} data-risk={action.riskCategory} data-status={action.status}>
      <div className={styles.confirmHeader}>
        <span className={styles.riskBadge} data-risk={action.riskCategory}>
          <Icon name={risk.icon} />
          {risk.label}
        </span>
        <span className={styles.confirmStatus} data-status={action.status}>
          {statusLabels[action.status]}
        </span>
      </div>
      <strong className={styles.confirmTitle}>{action.preview.title}</strong>
      <p className={styles.confirmSummary}>{action.preview.summary}</p>
      {!!action.preview.fields?.length && (
        <dl className={styles.confirmFields}>
          {action.preview.fields.map((field, index) => (
            <div key={index}>
              <dt>{field.label}</dt>
              <dd>
                {field.before ? <><s className={styles.beforeValue}>{field.before}</s> → {field.value}</> : field.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {action.preview.warning && <p className={styles.confirmWarning}>{action.preview.warning}</p>}
      {action.resultSummary && <p className={styles.confirmResult}>{action.resultSummary}</p>}
      {action.errorMessage && <p className={styles.confirmError}>{action.errorMessage}</p>}
      {isPending && (
        <div className={styles.confirmFooter}>
          <small>Hết hạn lúc {clockFormat.format(new Date(action.expiresAt))}</small>
          <div className={styles.confirmButtons}>
            <button type="button" className={styles.cancelBtn} disabled={isExecuting} onClick={() => onDecide(action.id, 'cancel')}>
              Hủy
            </button>
            <button
              type="button"
              className={isDanger ? styles.dangerBtn : styles.primaryBtn}
              disabled={isExecuting}
              onClick={() => onDecide(action.id, 'confirm')}
            >
              {isExecuting ? 'Đang xử lý…' : (action.preview.confirmLabel || 'Xác nhận')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function renderFormattedText(text: string) {
  // Pure JSX inline formatting (no HTML injection): supports **bold**, *italic*, and `code`.
  const tokens = text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g);
  return tokens.map((token, index) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return <strong key={index}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      return <em key={index}>{token.slice(1, -1)}</em>;
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return <code key={index}>{token.slice(1, -1)}</code>;
    }
    return token;
  });
}

function AssistantBubble({
  message,
  results,
  pendingActions,
  actingId,
  onDecide,
}: {
  message: string;
  results?: AssistantResult[];
  pendingActions?: AssistantPendingAction[];
  actingId?: string;
  onDecide?: (actionId: string, decision: 'confirm' | 'cancel') => void;
}) {
  return (
    <div className={styles.assistantRow} aria-label="Trợ lý AI">
      <YoogiAvatar />
      <div className={styles.assistantBody}>
        <div className={styles.assistantBubble}><p>{renderFormattedText(message)}</p></div>
        {!!results?.length && <ResultsCard results={results} />}
        {!!pendingActions?.length && onDecide && pendingActions.map(action => (
          <ConfirmationCard key={action.id} action={action} busy={actingId === action.id} onDecide={onDecide} />
        ))}
      </div>
    </div>
  );
}

function buildShortcuts(isAdminOrOwner: boolean, hasCoachProfile: boolean) {
  if (isAdminOrOwner) {
    return [
      { icon: 'apartment', label: 'Cơ sở & lịch', draft: 'Tạo cơ sở ' },
      { icon: 'person_add', label: 'Học viên', draft: 'Thêm học viên ' },
      { icon: 'payments', label: 'Thu chi', draft: 'Báo cáo thu chi tháng này' },
    ];
  }
  if (hasCoachProfile) {
    return [
      { icon: 'today', label: 'Lịch hôm nay', draft: 'Lịch dạy hôm nay của tôi' },
      { icon: 'fact_check', label: 'Check-in', draft: 'Check-in ca dạy hôm nay' },
      { icon: 'account_balance_wallet', label: 'Thu nhập', draft: 'Xem thu nhập của tôi' },
    ];
  }
  return [
    { icon: 'today', label: 'Lịch dạy', draft: 'Xem lịch dạy hôm nay' },
    { icon: 'search', label: 'Tra cứu', draft: 'Tổng quan trung tâm' },
  ];
}

export default function ClassAssistant({
  organizationId,
  organizationName,
  userId,
  userName,
  isAdminOrOwner = false,
  canImportExcel = false,
  hasCoachProfile = false,
}: {
  organizationId: string;
  organizationName: string;
  userId: string;
  userName: string;
  isAdminOrOwner?: boolean;
  canImportExcel?: boolean;
  hasCoachProfile?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(Date.now);
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [active, setActive] = useState<ActiveRequest>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingId, setActingId] = useState<string>();
  const [clearing, setClearing] = useState(false);
  const [unsavedTurns, setUnsavedTurns] = useState<AssistantChatTurn[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const id = useId();
  const queryClient = useQueryClient();
  const historyKey = ['class-assistant-chat', organizationId, userId];
  const historyUrl = `/api/assistant?organizationId=${encodeURIComponent(organizationId)}`;
  const history = useQuery({
    queryKey: historyKey,
    enabled: isOpen,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(historyUrl, { signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Chưa tải được lịch sử trò chuyện.');
      return await response.json() as AssistantChatTurn[];
    },
  });

  const cutoff = openedAt - ASSISTANT_HISTORY_MS;
  const byId = new Map((history.data || emptyHistory).map(turn => [turn.id, turn]));
  for (const turn of unsavedTurns) if (!byId.has(turn.id)) byId.set(turn.id, turn);
  const turns = [...byId.values()]
    .filter(turn => Date.parse(turn.sentAt) >= cutoff)
    .sort((first, second) => Date.parse(first.sentAt) - Date.parse(second.sentAt));
  const today = dayFormat.format(openedAt);
  const pending = turns.at(-1)?.reply.pending || [];
  const initial = userName.trim().charAt(0).toLocaleUpperCase('vi-VN') || 'B';
  const loadingHistory = history.isPending && history.isFetching;
  const shortcuts = buildShortcuts(isAdminOrOwner, hasCoachProfile);

  useEffect(() => {
    if (isOpen && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      if (window.matchMedia('(pointer: fine)').matches) input.current?.focus({ preventScroll: true });
    }
    if (!isOpen && dialog.current?.open) dialog.current.close();
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight;
  }, [history.data, unsavedTurns, active, isOpen]);

  function invalidateModules(modules: AssistantModule[] | undefined) {
    if (!modules?.length) return;
    const prefixes = collectQueryPrefixes(modules);
    if (prefixes.size === 0) return;
    void queryClient.invalidateQueries({
      predicate: query => {
        const key0 = String(query.queryKey[0]);
        if (!prefixes.has(key0)) return false;
        if (key0 === 'class_students_enrolled') return query.queryKey[2] === organizationId;
        return query.queryKey[1] === organizationId;
      },
    });
  }

  function patchPendingAction(updated: AssistantPendingAction) {
    const patchList = (list: AssistantChatTurn[]) => list.map(turn => {
      if (!turn.reply.pendingActions?.some(a => a.id === updated.id)) return turn;
      return {
        ...turn,
        reply: {
          ...turn.reply,
          pendingActions: turn.reply.pendingActions.map(a => a.id === updated.id ? updated : a),
        },
      };
    });
    queryClient.setQueryData<AssistantChatTurn[]>(historyKey, prev => prev ? patchList(prev) : prev);
    setUnsavedTurns(prev => patchList(prev));
  }

  async function decideAction(actionId: string, decision: 'confirm' | 'cancel') {
    if (actingId || clearing) return;
    setActingId(actionId);
    setNotice('');
    try {
      const response = await fetch('/api/assistant/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId, actionId, decision }),
      });
      const data = await response.json().catch(() => null) as {
        action?: AssistantPendingAction;
        affectedModules?: AssistantModule[];
        error?: string;
      } | null;
      if (data?.action) patchPendingAction(data.action);
      if (!response.ok) {
        setNotice(data?.error || 'Chưa cập nhật được trạng thái xác nhận.');
        return;
      }
      if (decision === 'confirm') invalidateModules(data?.affectedModules);
    } catch {
      setNotice('Kết nối bị gián đoạn. Hãy tải lại lịch sử để kiểm tra trạng thái xác nhận.');
    } finally {
      setActingId(undefined);
    }
  }

  async function send(request: ChatRequest, retry = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    setActive({ request });
    if (!retry) {
      setDraft('');
      setFile(null);
    }

    try {
      const body = new FormData();
      body.set('requestId', request.id);
      body.set('organizationId', organizationId);
      body.set('message', request.message);
      body.set('pending', JSON.stringify(request.pending));
      if (request.file) body.set('file', request.file);
      if (retry) body.set('retry', 'true');

      const response = await fetch('/api/assistant', { method: 'POST', body });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) {
        setActive({ request, error: data?.error || 'Chưa nhận được phản hồi từ trợ lý.', canRetry: !data || response.status >= 500 });
        return;
      }

      const {
        sentAt,
        historySaved,
        message,
        results,
        pending: remaining,
        pendingActionIds,
        pendingActions,
        affectedModules,
        entityRefs,
      }: AssistantReply & { sentAt: string; historySaved: boolean } = data;
      const turn: AssistantChatTurn = {
        id: request.id,
        sentAt,
        message: request.message,
        fileName: request.file?.name || null,
        reply: {
          message,
          results: Array.isArray(results) ? results : [],
          pending: Array.isArray(remaining) ? remaining : [],
          pendingActionIds,
          pendingActions,
          affectedModules,
          entityRefs,
        },
      };
      await queryClient.cancelQueries({ queryKey: historyKey, exact: true });
      if (historySaved) {
        queryClient.setQueryData<AssistantChatTurn[]>(historyKey, previous => [
          ...(previous || emptyHistory).filter(item => item.id !== turn.id),
          turn,
        ].slice(-30));
      } else {
        setUnsavedTurns(previous => [...previous, turn].slice(-30));
        setNotice('Tin nhắn này chỉ hiển thị trong phiên hiện tại.');
      }
      setActive(undefined);
      invalidateModules(affectedModules);
    } catch {
      setActive({ request, error: 'Kết nối bị gián đoạn. Hãy thử lại để kiểm tra kết quả.', canRetry: true });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function clearHistory() {
    if (inFlight.current || !window.confirm('Xóa lịch sử trò chuyện tại trung tâm này? Các yêu cầu đang chờ xác nhận sẽ bị hủy, dữ liệu đã lưu vẫn giữ nguyên.')) return;
    inFlight.current = true;
    setClearing(true);
    try {
      const response = await fetch(historyUrl, { method: 'DELETE' });
      if (!response.ok) throw new Error('clear failed');
      await queryClient.cancelQueries({ queryKey: historyKey, exact: true });
      queryClient.setQueryData(historyKey, []);
      setUnsavedTurns([]);
      setActive(undefined);
      setDraft('');
      setFile(null);
      setNotice('');
      input.current?.focus();
    } catch {
      setNotice('Chưa xóa được lịch sử. Bạn hãy thử lại.');
    } finally {
      inFlight.current = false;
      setClearing(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if ((!message && !file) || busy || clearing || loadingHistory) return;
    void send({ id: crypto.randomUUID(), sentAt: new Date().toISOString(), message, file, pending });
  }

  function startDraft(value: string) {
    setDraft(previous => previous.trim() ? previous : value);
    input.current?.focus();
  }

  const welcomeMessage = isAdminOrOwner
    ? 'Chào bạn! Mình có thể tra cứu và hỗ trợ quản lý cơ sở, lớp học, lịch dạy, học viên, HLV, điểm danh, học phí, sổ quỹ, lương và cài đặt. Các thao tác xóa, tài chính, lương và phân quyền sẽ hiện thẻ để bạn bấm Xác nhận.'
    : 'Chào bạn! Mình có thể xem lịch dạy, check-in/out, điểm danh lớp bạn phụ trách và tra cứu thu nhập cá nhân.';

  return (
    <>
      <button ref={launcher} type="button" className={styles.launcher} aria-label="Mở trợ lý AI"
        title="Trợ lý AI" aria-haspopup="dialog" aria-controls={id} aria-expanded={isOpen}
        onClick={() => { setOpenedAt(Date.now()); setIsOpen(true); }}>
        <Icon name="auto_awesome" />
      </button>
      <dialog ref={dialog} id={id} className={styles.panel} aria-labelledby={`${id}-title`}
        onClose={() => { setIsOpen(false); launcher.current?.focus({ preventScroll: true }); }}
        onClick={event => {
          if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) setIsOpen(false);
        }}>
        <header className={styles.header}>
          <button type="button" className={styles.iconButton} aria-label="Đóng trợ lý" title="Đóng trợ lý" onClick={() => setIsOpen(false)}>
            <Icon name="chevron_right" />
          </button>
          <span className={styles.brandAvatar}><YoogiAvatar /><span /></span>
          <div className={styles.heading}>
            <h2 id={`${id}-title`}>Trợ lý AI</h2>
            <p>Lịch sử 48 giờ</p>
          </div>
          <button type="button" className={`${styles.iconButton} ${styles.clear}`} aria-label="Xóa lịch sử chat" title="Xóa lịch sử chat"
            disabled={busy || clearing || loadingHistory || (!turns.length && !active)} onClick={() => void clearHistory()}>
            <Icon name="delete_outline" />
          </button>
          <span className={styles.workspace} title={organizationName}>
            <Icon name="apartment" /><span>{organizationName}</span>
          </span>
        </header>

        <div className={styles.conversation} ref={scrollArea} role="log" aria-label="Cuộc trò chuyện" aria-live="polite">
          {loadingHistory ? <p className={styles.historyNote} role="status">Đang tải cuộc trò chuyện…</p> : (
            !turns.length && !active && <AssistantBubble message={welcomeMessage} />
          )}
          {history.isError && !history.data && !active && !turns.length && (
            <p className={styles.historyNote}>Chưa tải được lịch sử. <button type="button" onClick={() => void history.refetch()}>Tải lại</button></p>
          )}
          {turns.map((turn, index) => {
            const previous = turns[index - 1];
            const timestamp = Date.parse(turn.sentAt);
            const showTime = !previous || timestamp - Date.parse(previous.sentAt) >= 20 * 60_000
              || dayFormat.format(timestamp) !== dayFormat.format(Date.parse(previous.sentAt));

            return (
              <div className={styles.turn} key={turn.id}>
                {showTime && <time className={styles.time} dateTime={turn.sentAt}>{formatTimestamp(turn.sentAt, today)}</time>}
                <UserBubble message={turn.message} fileName={turn.fileName} initial={initial} />
                <AssistantBubble
                  message={turn.reply.message}
                  results={turn.reply.results}
                  pendingActions={turn.reply.pendingActions}
                  actingId={actingId}
                  onDecide={(actionId, decision) => void decideAction(actionId, decision)}
                />
              </div>
            );
          })}
          {active && (
            <div className={styles.turn}>
              <UserBubble message={active.request.message} fileName={active.request.file?.name || null} initial={initial} />
              {busy && (
                <div className={styles.assistantRow} role="status" aria-label="Trợ lý đang xử lý">
                  <YoogiAvatar />
                  <div className={`${styles.assistantBubble} ${styles.typing}`} aria-hidden="true"><span /><span /><span /></div>
                </div>
              )}
              {active.error && (
                <div className={styles.error} role="alert">
                  {active.error}
                  {active.canRetry && <button type="button" onClick={() => void send(active.request, true)}>Thử lại</button>}
                </div>
              )}
            </div>
          )}
          {notice && <p className={styles.historyNote} role="status">{notice}</p>}
        </div>

        <form className={styles.composer} onSubmit={submit}>
          <div className={styles.shortcuts}>
            {shortcuts.map(item => (
              <button key={item.label} type="button" disabled={clearing} onClick={() => startDraft(item.draft)}>
                <Icon name={item.icon} />{item.label}
              </button>
            ))}
          </div>
          {canImportExcel && file && (
            <div className={styles.fileChip}>
              <Icon name="table_view" /><span>{file.name}</span>
              <button type="button" className={styles.iconButton} aria-label="Bỏ tệp đính kèm" onClick={() => setFile(null)}><Icon name="close" /></button>
            </div>
          )}
          <div className={styles.inputRow}>
            {canImportExcel && (
              <>
                <input type="file" accept=".xlsx,.xls" ref={fileInput} hidden onChange={event => {
                  const selected = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (!selected) return;
                  if (!/\.xlsx?$/i.test(selected.name) || selected.size === 0 || selected.size > ASSISTANT_FILE_LIMIT) {
                    setNotice('Hãy chọn tệp Excel .xlsx hoặc .xls tối đa 4 MB.');
                    return;
                  }
                  setFile(selected);
                  setNotice('');
                }} />
                <button type="button" className={styles.iconButton} aria-label="Đính kèm Excel" title="Đính kèm Excel" disabled={busy || clearing}
                  onClick={() => fileInput.current?.click()}><Icon name="attach_file" /></button>
              </>
            )}
            <textarea ref={input} rows={1} maxLength={ASSISTANT_MESSAGE_LIMIT} aria-label="Tin nhắn cho trợ lý AI"
              value={draft} onChange={event => setDraft(event.target.value)}
              placeholder={file ? 'Mô tả tệp nếu cần…' : (isAdminOrOwner ? 'Nhắn việc bạn muốn quản lý hoặc tra cứu…' : 'Hỏi lịch dạy, check-in, điểm danh…')}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <button type="submit" className={styles.send} aria-label="Gửi tin nhắn" disabled={busy || clearing || loadingHistory || (!draft.trim() && !file)}>
              <Icon name="send" />
            </button>
          </div>
          <p className={styles.composerNote}>
            {file
              ? `Excel tối đa ${ASSISTANT_ROW_LIMIT} dòng. Yoogi lưu các hồ sơ đủ thông tin khi gửi.`
              : 'Thao tác xóa, tài chính, lương và phân quyền luôn cần bạn bấm Xác nhận.'}
          </p>
        </form>
      </dialog>
    </>
  );
}
