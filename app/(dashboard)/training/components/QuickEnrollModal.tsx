'use client';

import { useMemo, useState } from 'react';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { Button } from '@/app/components/ui/Button';
import { Select } from '@/app/components/ui/Input';
import { Badge } from '@/app/components/ui/Badge';
import { bulkEnrollStudentsAction } from '../actions';
import styles from './QuickEnrollModal.module.css';

type FilterMode = 'unenrolled' | 'other_class' | 'all';

export interface QuickEnrollStudent {
  id: string;
  name: string;
  nickname?: string | null;
  dob?: string | null;
  phone?: string | null;
  parent_phone?: string | null;
  status?: string | null;
  class_id?: string | null;
  class_name?: string | null;
  organization_belts?: { id?: string; name?: string } | null;
}

export interface QuickEnrollClassOption {
  id: string;
  name: string;
}

interface QuickEnrollModalProps {
  isOpen: boolean;
  onClose: () => void;
  classes: QuickEnrollClassOption[];
  students: QuickEnrollStudent[];
  lockedClassId?: string;
  lockedClassName?: string;
  onSuccess: (result: { count: number; className: string }) => void;
}

export function QuickEnrollModal({
  isOpen,
  onClose,
  classes,
  students,
  lockedClassId,
  lockedClassName,
  onSuccess,
}: QuickEnrollModalProps) {
  const defaultClassId = lockedClassId || (classes.length === 1 ? classes[0].id : classes[0]?.id || '');
  const [selectedClassId, setSelectedClassId] = useState(defaultClassId);
  const [filterMode, setFilterMode] = useState<FilterMode>('unenrolled');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const activeTargetClassId = lockedClassId || selectedClassId;
  const activeTargetClassName = lockedClassName || classes.find((c) => c.id === activeTargetClassId)?.name || '';

  const activeStudents = useMemo(
    () => students.filter((s) => (s.status || 'active') === 'active'),
    [students],
  );

  const counts = useMemo(() => {
    let unenrolled = 0;
    let otherClass = 0;
    for (const st of activeStudents) {
      if (!st.class_id) unenrolled++;
      else if (st.class_id !== activeTargetClassId) otherClass++;
    }
    return {
      unenrolled,
      otherClass,
      all: activeStudents.length,
    };
  }, [activeStudents, activeTargetClassId]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeStudents.filter((st) => {
      if (filterMode === 'unenrolled' && st.class_id) return false;
      if (filterMode === 'other_class' && (!st.class_id || st.class_id === activeTargetClassId)) return false;

      if (!q) return true;
      const hay = [
        st.name,
        st.nickname,
        st.phone,
        st.parent_phone,
        st.organization_belts?.name,
        st.class_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [activeStudents, activeTargetClassId, filterMode, search]);

  const selectableVisible = useMemo(
    () => filteredStudents.filter((st) => st.class_id !== activeTargetClassId),
    [filteredStudents, activeTargetClassId],
  );

  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((st) => selectedIds.has(st.id));

  const transferCount = useMemo(() => {
    let n = 0;
    for (const st of activeStudents) {
      if (selectedIds.has(st.id) && st.class_id && st.class_id !== activeTargetClassId) {
        n++;
      }
    }
    return n;
  }, [activeStudents, activeTargetClassId, selectedIds]);

  const handleClassChange = (nextClassId: string) => {
    setSelectedClassId(nextClassId);
    setError('');
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const st of activeStudents) {
        if (prev.has(st.id) && st.class_id !== nextClassId) {
          next.add(st.id);
        }
      }
      return next;
    });
  };

  const toggleStudent = (student: QuickEnrollStudent) => {
    if (student.class_id === activeTargetClassId) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(student.id)) next.delete(student.id);
      else next.add(student.id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const st of selectableVisible) next.delete(st.id);
      } else {
        for (const st of selectableVisible) next.add(st.id);
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    setError('');
    if (!activeTargetClassId) {
      setError('Vui lòng chọn lớp học đích.');
      return;
    }
    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      setError('Vui lòng chọn ít nhất một học viên.');
      return;
    }

    setSaving(true);
    const res = await bulkEnrollStudentsAction(activeTargetClassId, ids);
    setSaving(false);

    if (!res.success) {
      setError(res.error || 'Không thể xếp học viên vào lớp.');
      return;
    }

    onSuccess({
      count: res.count ?? ids.length,
      className: res.className || activeTargetClassName,
    });
  };

  return (
    <Modal isOpen={isOpen} maxWidth="640px" onClose={saving ? () => {} : onClose}>
      <ModalHeader
        title={lockedClassId ? `Thêm nhanh học viên vào lớp` : 'Xếp lớp nhanh'}
        onClose={saving ? () => {} : onClose}
      />
      <ModalBody>
        <div className={styles.container}>
          {error && (
            <div className={styles.errorBanner}>
              <span className="material-icons-round" style={{ fontSize: 18 }}>error_outline</span>
              <span>{error}</span>
            </div>
          )}

          {/* Target Class */}
          <div className={styles.targetCard}>
            {lockedClassId ? (
              <div className={styles.targetLockedRow}>
                <span className={`material-icons-round ${styles.targetLockedIcon}`}>sports_martial_arts</span>
                <span>Lớp đích: {activeTargetClassName}</span>
              </div>
            ) : (
              <Select
                label="Chọn lớp học đích"
                value={activeTargetClassId}
                onChange={(e) => handleClassChange(e.target.value)}
                options={
                  classes.length > 0
                    ? classes.map((c) => ({ value: c.id, label: c.name }))
                    : [{ value: '', label: '-- Chưa có lớp hoạt động --' }]
                }
              />
            )}
          </div>

          {/* Filter Pills */}
          <div className={styles.controlsRow}>
            <div className={styles.filterTabs}>
              <button
                type="button"
                className={`${styles.filterTab} ${filterMode === 'unenrolled' ? styles.filterTabActive : ''}`}
                onClick={() => setFilterMode('unenrolled')}
              >
                Chưa xếp lớp
                <span className={styles.filterCount}>{counts.unenrolled}</span>
              </button>
              <button
                type="button"
                className={`${styles.filterTab} ${filterMode === 'other_class' ? styles.filterTabActive : ''}`}
                onClick={() => setFilterMode('other_class')}
              >
                Đang ở lớp khác
                <span className={styles.filterCount}>{counts.otherClass}</span>
              </button>
              <button
                type="button"
                className={`${styles.filterTab} ${filterMode === 'all' ? styles.filterTabActive : ''}`}
                onClick={() => setFilterMode('all')}
              >
                Tất cả
                <span className={styles.filterCount}>{counts.all}</span>
              </button>
            </div>
          </div>

          {/* Search */}
          <div className={styles.searchWrap}>
            <span className={`material-icons-round ${styles.searchIcon}`}>search</span>
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Tìm theo họ tên, nickname, SĐT hoặc cấp đai..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className={styles.searchClear}
                onClick={() => setSearch('')}
                title="Xóa tìm kiếm"
              >
                <span className="material-icons-round" style={{ fontSize: 16 }}>close</span>
              </button>
            )}
          </div>

          {/* Select All Bar */}
          <div className={styles.selectBar}>
            <label className={styles.selectAllLabel}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={allVisibleSelected}
                disabled={selectableVisible.length === 0}
                onChange={toggleSelectAllVisible}
              />
              <span>Chọn tất cả đang hiển thị ({selectableVisible.length})</span>
            </label>
            <div className={styles.selectMeta}>
              <span className={styles.selectedPill}>Đã chọn: {selectedIds.size}</span>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  className={styles.clearBtn}
                  onClick={() => setSelectedIds(new Set())}
                >
                  Bỏ chọn
                </button>
              )}
            </div>
          </div>

          {/* Student List */}
          <div className={styles.list}>
            {filteredStudents.length === 0 ? (
              <div className={styles.emptyState}>
                <span className={`material-icons-round ${styles.emptyIcon}`}>person_search</span>
                <span>
                  {search
                    ? 'Không tìm thấy học viên phù hợp với từ khóa.'
                    : filterMode === 'unenrolled'
                      ? 'Tất cả học viên tại cơ sở đã được xếp lớp.'
                      : filterMode === 'other_class'
                        ? 'Không có học viên nào đang ở lớp khác.'
                        : 'Chưa có học viên nào tại cơ sở này.'}
                </span>
              </div>
            ) : (
              filteredStudents.map((st) => {
                const isInTargetClass = Boolean(activeTargetClassId && st.class_id === activeTargetClassId);
                const isOtherClass = Boolean(st.class_id && st.class_id !== activeTargetClassId);
                const isSelected = selectedIds.has(st.id);

                return (
                  <div
                    key={st.id}
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-disabled={isInTargetClass}
                    tabIndex={isInTargetClass ? -1 : 0}
                    className={`${styles.studentRow} ${isSelected ? styles.studentRowSelected : ''} ${isInTargetClass ? styles.studentRowDisabled : ''}`}
                    onClick={() => toggleStudent(st)}
                    onKeyDown={(e) => {
                      if (isInTargetClass) return;
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        toggleStudent(st);
                      }
                    }}
                  >
                    <input
                      type="checkbox"
                      className={styles.checkbox}
                      checked={isSelected}
                      disabled={isInTargetClass}
                      onChange={() => toggleStudent(st)}
                      onClick={(e) => e.stopPropagation()}
                    />
                    <div className={styles.studentMain}>
                      <div className={styles.studentNameLine}>
                        <span className={styles.studentName}>{st.name}</span>
                        {st.nickname ? (
                          <span className={styles.studentNickname}>({st.nickname})</span>
                        ) : null}
                      </div>
                      <div className={styles.studentSubLine}>
                        {st.dob ? (
                          <span>{new Date(st.dob).toLocaleDateString('vi-VN')}</span>
                        ) : null}
                        {isInTargetClass && (
                          <span className={styles.sameClassTag}>Đã trong lớp</span>
                        )}
                        {isOtherClass && st.class_name && (
                          <span className={styles.currentClassTag}>Đang học: {st.class_name}</span>
                        )}
                      </div>
                    </div>
                    <div className={styles.studentRight}>
                      {st.organization_belts?.name ? (
                        <Badge variant="info">{st.organization_belts.name}</Badge>
                      ) : (
                        <span className={styles.noBelt}>Chưa có đai</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {transferCount > 0 && (
            <div className={styles.transferHint}>
              <span className={`material-icons-round ${styles.transferHintIcon}`}>swap_horiz</span>
              <span>
                <strong>{transferCount}</strong> học viên đang ở lớp khác sẽ được chuyển sang lớp <strong>{activeTargetClassName}</strong>.
              </span>
            </div>
          )}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
          Hủy
        </Button>
        <Button
          type="button"
          variant="primary"
          isLoading={saving}
          disabled={!activeTargetClassId || selectedIds.size === 0}
          onClick={handleSubmit}
          leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>group_add</span>}
        >
          {selectedIds.size > 0 ? `Xếp vào lớp (${selectedIds.size})` : 'Xếp vào lớp'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
