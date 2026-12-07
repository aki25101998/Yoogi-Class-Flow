'use client';

import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { useDashboardContext } from '../DashboardProvider';
import { useMyAttendance } from '@/hooks/useMyAttendance';
import { formatBusinessTime } from '@/utils/date';
import { getAttendanceHref } from '@/utils/attendance-navigation';

// UI Components
import { PageHeader } from '@/app/components/ui/PageHeader';
import { Card } from '@/app/components/ui/Card';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Badge } from '@/app/components/ui/Badge';
import { Table, Thead, Tbody, Tr, Th, Td } from '@/app/components/ui/Table';
import styles from '@/app/styles/page-standard.module.css';

export default function MyAttendanceClient() {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const coachId = context?.coach?.id;

  const { sessions, isLoading } = useMyAttendance(organizationId, coachId);

  if (!coachId) {
    return (
      <div className="flex-col gap-6">
        <PageHeader title="Lịch sử chấm công" />
        <Card>
          <div className="p-6 text-danger font-medium">
            Bạn chưa được liên kết với hồ sơ HLV nào trong hệ thống.
          </div>
        </Card>
      </div>
    );
  }

  // Lịch sử 30 buổi gần nhất
  const displaySessions = sessions.slice(0, 30);

  return (
    <div className="flex-col gap-6">
      <PageHeader 
        title="Lịch sử chấm công"
        description="30 ca dạy đã ghi nhận gần nhất"
      />
      
      {isLoading ? (
        <div className="animate-pulse space-y-4">
          <div className="h-12 bg-surface-hover rounded w-full"></div>
          <div className="h-12 bg-surface-hover rounded w-full"></div>
          <div className="h-12 bg-surface-hover rounded w-full"></div>
        </div>
      ) : displaySessions.length === 0 ? (
        <EmptyState 
          title="Chưa có dữ liệu điểm danh"
          description="Hệ thống chưa ghi nhận buổi dạy nào của bạn."
          icon="history"
        />
      ) : (
        <div className={styles.listContainer}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>Các ca đã ghi nhận</h3>
            <span className={styles.sectionCount}>{displaySessions.length} buổi</span>
          </div>
          <Card>
            <div className="overflow-x-auto">
              <Table>
                <Thead>
                  <Tr>
                    <Th>Ngày</Th>
                    <Th>Địa điểm dạy</Th>
                    <Th>Lớp</Th>
                    <Th>Khung giờ</Th>
                    <Th>Trạng thái</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {displaySessions.map((s: any) => {
                    const venueName = s.venue_classes?.venues?.name || 'Trụ sở chính';
                    const className = s.venue_classes?.name || '---';
                    const timeRange = s.start_time && s.end_time ? `${s.start_time} - ${s.end_time}` : null;

                    return (
                      <Tr key={s.id}>
                        <Td className="font-medium text-main whitespace-nowrap">{s.date}</Td>
                        <Td className="text-secondary text-sm">{venueName}</Td>
                        <Td className="text-secondary text-sm">
                          {s.status === 'replaced' || s.status === 'cancelled' ? className : (
                            <Link href={getAttendanceHref({ date: s.date, sessionId: s.id })} title="Xem điểm danh học viên">{className}</Link>
                          )}
                        </Td>
                        <Td className="text-secondary text-sm whitespace-nowrap">
                          {timeRange ? (
                            <span>{timeRange}</span>
                          ) : (
                            <span className="text-muted text-xs">--:--</span>
                          )}
                        </Td>
                        <Td>
                          {s.status === 'checked_in' && <Badge variant="warning">Đã Check-in</Badge>}
                          {s.status === 'approved' && <Badge variant="primary">Đã được duyệt</Badge>}
                          {s.status === 'paid' && <Badge variant="success">Đã thanh toán lương</Badge>}
                          {s.status === 'cancelled' && <Badge variant="danger">Đã Hủy</Badge>}
                          {s.status === 'replaced' && <Badge variant="warning">Đã đổi HLV</Badge>}
                          {s.status === 'absent' && <Badge variant="danger">Vắng</Badge>}
                          {s.status === 'excused' && <Badge variant="warning">Có phép</Badge>}
                          {s.approval_status === 'approved' && <Badge variant="success">Đã duyệt công</Badge>}
                          {s.approval_status === 'rejected' && <Badge variant="danger">Công bị từ chối</Badge>}
                          {s.check_in_at && <div className="text-sm">Vào {formatBusinessTime(s.check_in_at)}{s.check_out_at && ` · Ra ${formatBusinessTime(s.check_out_at)}`}</div>}
                          {(s.status === 'pending' || s.status === 'scheduled') && <Badge variant="default">Chưa Check-in</Badge>}
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
