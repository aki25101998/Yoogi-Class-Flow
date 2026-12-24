'use client';

import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ASSISTANT_FILE_LIMIT, ASSISTANT_MESSAGE_LIMIT, ASSISTANT_ROW_LIMIT,
  type AssistantOperation, type AssistantReply, type AssistantResult,
} from '@/types/class-assistant';
import styles from './ClassAssistant.module.css';

const OpenAssistantContext = createContext<() => void>(() => {});
export const useOpenClassAssistant = () => useContext(OpenAssistantContext);

const outcomeLabels = { created: 'Đã thêm', updated: 'Đã cập nhật', skipped: 'Đã có', needs_input: 'Cần bổ sung' };

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  fileName?: string;
  results?: AssistantResult[];
};

type ChatRequest = {
  id: string;
  message: string;
  file: File | null;
  pending: AssistantOperation[];
};

export function ClassAssistantProvider({ children, organizationId, organizationName }: {
  children: ReactNode;
  organizationId: string;
  organizationName: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retryRequest, setRetryRequest] = useState<ChatRequest>();
  const [pending, setPending] = useState<AssistantOperation[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isOpen && !dialog.current?.open) {
      dialog.current?.showModal();
      input.current?.focus({ preventScroll: true });
    }
    if (!isOpen && dialog.current?.open) dialog.current.close();
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && scrollArea.current) scrollArea.current.scrollTop = scrollArea.current.scrollHeight;
  }, [messages, busy, error, isOpen]);

  async function send(request: ChatRequest, retry = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setRetryRequest(undefined);
    if (!retry) {
      setMessages(previous => [...previous, {
        id: request.id, role: 'user', text: request.message, fileName: request.file?.name,
      }]);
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
        if (response.status >= 500) setRetryRequest(request);
        setError(data?.error || 'Chưa nhận được phản hồi từ trợ lý. Hãy gửi lại yêu cầu.');
        return;
      }
      const result: AssistantReply = data;
      setPending(result.pending);
      setMessages(previous => [...previous, { id: `${request.id}-reply`, role: 'assistant', text: result.message, results: result.results }]);

      if (result.results.some(item => item.outcome === 'created' || item.outcome === 'updated')) {
        const keys = ['students', 'student_kpi_stats', 'coaches', 'activeCoaches', 'attendanceData', 'todaySessions'];
        void queryClient.invalidateQueries({ predicate: query => (
          query.queryKey[0] === 'class_students_enrolled' && query.queryKey[2] === organizationId
        ) || (keys.includes(String(query.queryKey[0])) && query.queryKey[1] === organizationId) });
      }
    } catch {
      setRetryRequest(request);
      setError('Kết nối bị gián đoạn. Hãy thử lại để kiểm tra kết quả.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if ((!message && !file) || busy) return;
    void send({ id: crypto.randomUUID(), message, file, pending });
  }

  return (
    <OpenAssistantContext.Provider value={() => setIsOpen(true)}>
      {children}
      <dialog ref={dialog} className={styles.panel} aria-labelledby="class-assistant-title" onClose={() => setIsOpen(false)}>
        <header className={styles.header}>
          <span className={styles.avatar}><span className="material-icons-round" aria-hidden="true">auto_awesome</span></span>
          <div className={styles.heading}>
            <h2 id="class-assistant-title">Trợ lý Yoogi</h2>
            <p>{organizationName}</p>
          </div>
          <button type="button" className={styles.iconButton} aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới"
            disabled={busy || (!messages.length && !draft && !file)} onClick={() => {
              setMessages([]);
              setPending([]);
              setDraft('');
              setFile(null);
              setError('');
              setRetryRequest(undefined);
              input.current?.focus();
            }}>
            <span className="material-icons-round" aria-hidden="true">add_comment</span>
          </button>
          <button type="button" className={styles.iconButton} aria-label="Đóng trợ lý" onClick={() => setIsOpen(false)}>
            <span className="material-icons-round" aria-hidden="true">close</span>
          </button>
        </header>

        <div className={styles.conversation} ref={scrollArea} role="log" aria-label="Cuộc trò chuyện" aria-live="polite">
          {messages.length === 0 && (
            <div className={styles.welcome}>
              <span className={styles.welcomeIcon}><span className="material-icons-round" aria-hidden="true">forum</span></span>
              <h3>Bạn muốn nhập hồ sơ nào?</h3>
              <p>Nhắn như bình thường hoặc gửi Excel. Hồ sơ đủ thông tin sẽ được lưu ngay khi gửi.</p>
              <div className={styles.suggestions}>
                <button type="button" onClick={() => { setDraft('Thêm học viên '); input.current?.focus(); }}>
                  <span className="material-icons-round" aria-hidden="true">person_add</span> Thêm học viên
                </button>
                <button type="button" onClick={() => { setDraft('Cập nhật HLV '); input.current?.focus(); }}>
                  <span className="material-icons-round" aria-hidden="true">edit</span> Cập nhật HLV
                </button>
                <button type="button" onClick={() => fileInput.current?.click()}>
                  <span className="material-icons-round" aria-hidden="true">table_view</span> Gửi Excel
                </button>
              </div>
            </div>
          )}
          {messages.map(message => (
            <article key={message.id} aria-label={message.role === 'assistant' ? 'Trợ lý Yoogi' : 'Bạn'}
              className={`${styles.message} ${message.role === 'user' ? styles.user : styles.assistant}`}>
              {message.fileName && <div className={styles.attachment}><span className="material-icons-round" aria-hidden="true">table_view</span>{message.fileName}</div>}
              {message.text && <p>{message.text}</p>}
              {!!message.results?.length && (
                <details className={styles.results} open={message.results.length <= 5 ? true : undefined}>
                  <summary>Xem {message.results.length} kết quả</summary>
                  <ul>
                    {message.results.map((item, index) => (
                      <li key={index}>
                        <div className={styles.resultTitle}>
                          <strong>{item.label}</strong><span data-outcome={item.outcome}>{outcomeLabels[item.outcome]}</span>
                        </div>
                        {item.source && <small>{item.source}</small>}
                        <p>{item.detail}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </article>
          ))}
          {busy && <p className={styles.working} role="status"><span className="material-icons-round" aria-hidden="true">sync</span> Đang xử lý…</p>}
          {error && (
            <div className={styles.error} role="alert">
              {error}
              {retryRequest && <button type="button" onClick={() => void send(retryRequest, true)}>Thử lại</button>}
            </div>
          )}
        </div>

        <form className={styles.composer} onSubmit={submit}>
          {file && <div className={styles.fileChip}>
            <span className="material-icons-round" aria-hidden="true">table_view</span><span>{file.name}</span>
            <button type="button" className={styles.iconButton} aria-label="Bỏ file đính kèm" onClick={() => setFile(null)}>
              <span className="material-icons-round" aria-hidden="true">close</span>
            </button>
          </div>}
          <div className={styles.inputRow}>
            <input type="file" accept=".xlsx,.xls" ref={fileInput} hidden onChange={event => {
              const selected = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!selected) return;
              if (!/\.xlsx?$/i.test(selected.name) || selected.size === 0 || selected.size > ASSISTANT_FILE_LIMIT) {
                setError('Hãy chọn file .xlsx hoặc .xls có dung lượng tối đa 4 MB.');
                setRetryRequest(undefined);
                return;
              }
              setFile(selected);
              setError('');
              setRetryRequest(undefined);
            }} />
            <button type="button" className={styles.iconButton} aria-label="Đính kèm Excel" title="Đính kèm Excel" disabled={busy}
              onClick={() => fileInput.current?.click()}>
              <span className="material-icons-round" aria-hidden="true">attach_file</span>
            </button>
            <textarea ref={input} rows={1} maxLength={ASSISTANT_MESSAGE_LIMIT} aria-label="Tin nhắn cho Trợ lý Yoogi"
              value={draft} onChange={event => setDraft(event.target.value)}
              placeholder={file ? 'Mô tả file nếu cần…' : 'Nhắn thông tin học viên hoặc HLV…'}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <button type="submit" className={styles.send} aria-label="Gửi để lưu" disabled={busy || (!draft.trim() && !file)}>
              <span className="material-icons-round" aria-hidden="true">arrow_upward</span>
            </button>
          </div>
          <p className={styles.composerNote}>{file ? `Excel tối đa ${ASSISTANT_ROW_LIMIT} dòng. Yoogi có thể dùng Gemini để nhận diện các tiêu đề cột.`
            : 'Tin nhắn được gửi đến Gemini để đọc thông tin hồ sơ.'}</p>
        </form>
      </dialog>
    </OpenAssistantContext.Provider>
  );
}
