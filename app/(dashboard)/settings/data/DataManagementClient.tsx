'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useDashboardContext } from '../../DashboardProvider';
import { resetOrganizationDataAction, seedSampleDataAction } from '../actions';
import { SettingsNavTabs } from '../components/SettingsNavTabs';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Button } from '@/app/components/ui/Button';
import { Card, CardContent } from '@/app/components/ui/Card';
import { Input } from '@/app/components/ui/Input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/app/components/ui/Modal';
import styles from '@/app/styles/page-standard.module.css';

export default function DataManagementClient() {
  const { context } = useDashboardContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'sample' | 'reset'>();
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const isReset = dialog === 'reset';
  const expected = ['xóa dữ liệu', 'xoa du lieu', 'xoa het', context?.organization?.name?.trim().toLowerCase()].filter(Boolean);
  const canSubmit = !isReset || expected.includes(confirmation.trim().toLowerCase());

  async function submit() {
    if (!dialog || !canSubmit || busy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await (isReset ? resetOrganizationDataAction() : seedSampleDataAction());
      if (!result.success) {
        setFeedback({ message: result.error || 'Không hoàn thành được thao tác.', error: true });
        return;
      }
      setDialog(undefined);
      setConfirmation('');
      setFeedback({ message: result.message || 'Đã cập nhật dữ liệu.' });
      await queryClient.invalidateQueries();
      router.refresh();
    } catch {
      setFeedback({ message: 'Chưa xác nhận được thay đổi. Hãy tải lại rồi kiểm tra dữ liệu.', error: true });
    } finally {
      setBusy(false);
    }
  }

  const notice = feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-danger' : 'text-success'}>{feedback.message}</p>;

  return (
    <div className="flex-col gap-6">
      <PageHeader title="Quản trị dữ liệu" />
      <SettingsNavTabs />
      {!dialog && notice}
      <Card>
        <CardContent className="flex-col gap-3">
          <h2 className={styles.sectionTitle}>Lịch sử và khôi phục</h2>
          <Link href="/settings/version-history" className={styles.actionBtnSecondary}>Xem lịch sử phiên bản</Link>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex-col gap-3">
          <h2 className={styles.sectionTitle}>Dữ liệu dùng thử</h2>
          <p className="text-secondary">Nạp ví dụ về cơ sở, lớp học, HLV, học viên, lịch dạy và giao dịch vào trung tâm đang mở.</p>
          <Button variant="outline" onClick={() => { setFeedback(undefined); setDialog('sample'); }}>Nạp dữ liệu mẫu</Button>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex-col gap-3">
          <h2 className={styles.sectionTitle}>Xóa dữ liệu trung tâm</h2>
          <p className="text-secondary">Xóa học viên, lớp, lịch, điểm danh và dữ liệu tài chính của trung tâm này.</p>
          <Button variant="danger" onClick={() => { setFeedback(undefined); setConfirmation(''); setDialog('reset'); }}>Xóa toàn bộ dữ liệu</Button>
        </CardContent>
      </Card>
      <Modal isOpen={!!dialog} onClose={() => { if (!busy) setDialog(undefined); }}>
        <ModalHeader title={isReset ? 'Xác nhận xóa toàn bộ dữ liệu' : 'Xác nhận nạp dữ liệu mẫu'} onClose={busy ? undefined : () => setDialog(undefined)} />
        <ModalBody className="flex-col gap-3">
          <p>Trung tâm đang chọn <strong>{context?.organization?.name}</strong></p>
          {isReset ? (
            <Input label="Nhập tên trung tâm hoặc “xóa dữ liệu”" value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} />
          ) : (
            <p className="text-secondary">Dữ liệu ví dụ sẽ xuất hiện trong danh sách, học phí và sổ quỹ của trung tâm.</p>
          )}
          {notice}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" disabled={busy} onClick={() => setDialog(undefined)}>Hủy</Button>
          <Button variant={isReset ? 'danger' : 'primary'} disabled={!canSubmit} isLoading={busy} onClick={submit}>{isReset ? 'Xác nhận xóa' : 'Nạp dữ liệu mẫu'}</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
