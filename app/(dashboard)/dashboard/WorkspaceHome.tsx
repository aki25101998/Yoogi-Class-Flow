'use client';

import { useOpenClassAssistant } from '@/app/components/assistant/ClassAssistant';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { canUseClassAssistant } from '@/utils/auth/class-assistant';
import { getCoachCheckinHref } from '@/utils/auth/workspace-home';
import { useDashboardContext } from '../DashboardProvider';
import styles from './WorkspaceHome.module.css';

export default function WorkspaceHome({ date }: { date: string }) {
  const { context } = useDashboardContext();
  const openAssistant = useOpenClassAssistant();
  const checkinHref = getCoachCheckinHref(context);

  return (
    <div className={styles.home}>
      <header className={styles.heading}>
        <p>{date}</p>
        <h1>Hôm nay</h1>
      </header>

      <div className={styles.actions}>
        <Link href="/attendance" className={styles.card}>
          <span className={styles.cardIcon}><span className="material-icons-round" aria-hidden="true">fact_check</span></span>
          <div><h2>Điểm danh học viên</h2><p>Chọn ca học và ghi nhận có mặt, vắng hoặc có phép.</p></div>
          <span className={`material-icons-round ${styles.arrow}`} aria-hidden="true">arrow_forward</span>
        </Link>
        <Link href={checkinHref} className={styles.card}>
          <span className={`${styles.cardIcon} ${styles.checkin}`}><span className="material-icons-round" aria-hidden="true">fingerprint</span></span>
          <div>
            <h2>Check-in giáo viên</h2>
            <p>{checkinHref === '/my-checkin' ? 'Ghi giờ vào và giờ ra theo ca dạy.' : 'Xem giờ vào, giờ ra và duyệt công theo ca dạy.'}</p>
          </div>
          <span className={`material-icons-round ${styles.arrow}`} aria-hidden="true">arrow_forward</span>
        </Link>
      </div>

      {canUseClassAssistant(context) && (
        <button type="button" className={styles.assistant} onClick={() => openAssistant()}>
          <span className={styles.assistantIcon}><span className="material-icons-round" aria-hidden="true">auto_awesome</span></span>
          <span className={styles.assistantText}><strong>Trợ lý Yoogi</strong><span>Thêm học viên và cập nhật HLV bằng tin nhắn hoặc Excel.</span></span>
          <span className={styles.chatLabel}>Mở chat <span className="material-icons-round" aria-hidden="true">arrow_outward</span></span>
        </button>
      )}
    </div>
  );
}
