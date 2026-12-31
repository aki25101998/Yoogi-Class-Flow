'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useDashboardContext } from '../../DashboardProvider';
import {
  addBeltsAction,
  applyBeltTemplateAction,
  deleteBeltAction,
  getBeltsAction,
  updateBeltAction,
} from './actions';
import { BELT_TEMPLATES, getBeltVisualStyle } from '@/constants/belt-templates';
import { PageHeader } from '@/app/components/ui/PageHeader';
import { SettingsNavTabs } from '../components/SettingsNavTabs';
import { Button } from '@/app/components/ui/Button';
import { Input } from '@/app/components/ui/Input';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';
import { Badge } from '@/app/components/ui/Badge';
import { EmptyState } from '@/app/components/ui/EmptyState';
import styles from './BeltsClient.module.css';

export default function BeltsClient({ initialBelts = [] }: { initialBelts?: any[] }) {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const queryClient = useQueryClient();

  const [belts, setBelts] = useState<any[]>(initialBelts);
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Bulk Add State
  const [beltNames, setBeltNames] = useState<string[]>(['']);
  const [isActive, setIsActive] = useState<boolean>(true);

  // Single Edit State
  const [editFormData, setEditFormData] = useState({ name: '', display_order: 1, is_active: true });

  // Template Modal State
  const [isTemplateOpen, setIsTemplateOpen] = useState(false);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState(BELT_TEMPLATES[0]?.key ?? '');
  const [templateMode, setTemplateMode] = useState<'append' | 'replace'>(initialBelts.length === 0 ? 'replace' : 'append');
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const [notice, setNotice] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const selectedTemplate = BELT_TEMPLATES.find((t) => t.key === selectedTemplateKey) ?? BELT_TEMPLATES[0];

  const invalidateBeltCaches = () => {
    void queryClient.invalidateQueries({ queryKey: ['activeBelts', organizationId] });
    void queryClient.invalidateQueries({ queryKey: ['students', organizationId] });
  };

  const fetchBelts = async () => {
    const res = await getBeltsAction();
    if (res.success && res.data) {
      setBelts(res.data);
    }
  };

  const resetForm = () => {
    setBeltNames(['']);
    setIsActive(true);
    setEditFormData({ name: '', display_order: 1, is_active: true });
    setIsAdding(false);
    setEditingId(null);
    setError('');
  };

  const handleOpenAdd = () => {
    setNotice('');
    setBeltNames(['']);
    setIsActive(true);
    setIsAdding(true);
  };

  const handleOpenTemplates = () => {
    setNotice('');
    setTemplateError('');
    setSelectedTemplateKey(BELT_TEMPLATES[0]?.key ?? '');
    setTemplateMode(belts.length === 0 ? 'replace' : 'append');
    setIsTemplateOpen(true);
  };

  const handleEdit = (belt: any) => {
    setNotice('');
    setEditingId(belt.id);
    setEditFormData({
      name: belt.name,
      display_order: belt.display_order,
      is_active: belt.is_active,
    });
    setIsAdding(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!editingId) {
      const validNames = beltNames.map((n) => n.trim()).filter((n) => n.length > 0);
      if (validNames.length === 0) {
        setError('Vui lòng nhập ít nhất một tên cấp đai hợp lệ.');
        return;
      }
      if (new Set(validNames).size !== validNames.length) {
        setError('Tên cấp đai bị trùng trong danh sách.');
        return;
      }
    }

    setLoading(true);
    try {
      if (editingId) {
        const res = await updateBeltAction(editingId, editFormData);
        if (res.success) {
          await fetchBelts();
          invalidateBeltCaches();
          resetForm();
        } else {
          setError(res.error || 'Lỗi khi lưu cấp đai');
        }
      } else {
        const res = await addBeltsAction({ names: beltNames, is_active: isActive });
        if (res.success && res.data) {
          setBelts((prev) => [...prev, ...res.data].sort((a, b) => a.display_order - b.display_order));
          invalidateBeltCaches();
          resetForm();
        } else {
          setError(res.error || 'Lỗi khi thêm cấp đai');
        }
      }
    } catch (err) {
      console.error(err);
      setError('Đã xảy ra lỗi không xác định.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyTemplate = async () => {
    if (!selectedTemplate || templateLoading) return;
    if (
      templateMode === 'replace'
      && belts.length > 0
      && !window.confirm(`Thay thế toàn bộ ${belts.length} cấp đai hiện tại bằng mẫu "${selectedTemplate.name}" (${selectedTemplate.belts.length} cấp đai)?`)
    ) {
      return;
    }

    setTemplateError('');
    setTemplateLoading(true);
    try {
      const res = await applyBeltTemplateAction({
        templateKey: selectedTemplate.key,
        mode: templateMode,
      });
      if (res.success && res.data) {
        setBelts(res.data);
        invalidateBeltCaches();
        setIsTemplateOpen(false);
        setNotice(
          templateMode === 'replace'
            ? `Đã áp dụng mẫu "${res.templateName}" (${res.data.length} cấp đai).`
            : res.addedCount && res.addedCount > 0
              ? `Đã bổ sung ${res.addedCount} cấp đai còn thiếu từ mẫu "${res.templateName}".`
              : `Tất cả cấp đai trong mẫu "${res.templateName}" đều đã có sẵn.`,
        );
      } else {
        setTemplateError(res.error || 'Không áp dụng được mẫu cấp đai.');
      }
    } catch (err) {
      console.error(err);
      setTemplateError('Đã xảy ra lỗi khi áp dụng mẫu cấp đai.');
    } finally {
      setTemplateLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Bạn có chắc muốn xóa cấp đai này? Việc này có thể ảnh hưởng đến các học viên đang có đai này. Khuyên dùng: Chuyển trạng thái sang "Tạm ẩn".')) {
      return;
    }

    // Optimistic removal + immediate renumber for instant UI feedback
    const previousBelts = belts;
    setNotice('');
    setDeletingId(id);
    setBelts((prev) =>
      prev
        .filter((b) => b.id !== id)
        .map((b, index) => ({ ...b, display_order: index + 1 })),
    );

    try {
      const res = await deleteBeltAction(id);
      if (res.success && res.data) {
        setBelts(res.data);
        invalidateBeltCaches();
      } else {
        setBelts(previousBelts);
        alert(res.error || 'Lỗi khi xóa');
      }
    } catch (err) {
      console.error(err);
      setBelts(previousBelts);
      alert('Lỗi hệ thống khi xóa.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Hệ thống Cấp Đai"
        description="Quản lý hệ thống cấp bậc võ đạo, thứ tự đai và lộ trình thăng cấp của học viên"
        primaryAction={
          <div className={styles.headerActions}>
            <Button
              type="button"
              variant="outline"
              onClick={handleOpenTemplates}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>auto_awesome</span>}
            >
              Mẫu cấp đai
            </Button>
            <Button
              type="button"
              onClick={handleOpenAdd}
              leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>add</span>}
            >
              Thêm cấp đai
            </Button>
          </div>
        }
      />

      <SettingsNavTabs />

      {notice && (
        <div className={styles.successBanner} role="status">
          <span className="material-icons-round" style={{ fontSize: 18, color: 'var(--success)' }}>check_circle</span>
          <span>{notice}</span>
        </div>
      )}

      {/* Template Picker Modal */}
      <Modal
        isOpen={isTemplateOpen}
        maxWidth="620px"
        onClose={templateLoading ? () => {} : () => setIsTemplateOpen(false)}
      >
        <ModalHeader
          title="Chọn mẫu cấp đai"
          onClose={templateLoading ? () => {} : () => setIsTemplateOpen(false)}
        />
        <ModalBody>
          {templateError && (
            <div className={styles.errorBox} role="alert">
              <span className="material-icons-round" style={{ fontSize: 18 }}>error_outline</span>
              <span>{templateError}</span>
            </div>
          )}

          <div className={styles.templateSection}>
            {BELT_TEMPLATES.map((template) => {
              const active = template.key === selectedTemplate?.key;
              return (
                <button
                  key={template.key}
                  type="button"
                  className={`${styles.templateCard} ${active ? styles.templateCardActive : ''}`}
                  onClick={() => {
                    setSelectedTemplateKey(template.key);
                    setTemplateError('');
                  }}
                >
                  <div className={styles.templateCardTop}>
                    <span className={styles.templateTitle}>
                      <span className="material-icons-round" style={{ fontSize: 20, color: 'var(--primary)' }}>
                        sports_martial_arts
                      </span>
                      <span>{template.name}</span>
                    </span>
                    <Badge variant={active ? 'primary' : 'default'}>
                      {template.belts.length} cấp đai
                    </Badge>
                  </div>
                  <p className={styles.templateDesc}>{template.description}</p>
                </button>
              );
            })}

            {selectedTemplate && (
              <div className={styles.previewBox}>
                <span className={styles.bulkLabel}>
                  Xem trước danh sách cấp đai ({selectedTemplate.name})
                </span>
                <div className={styles.previewGrid}>
                  {selectedTemplate.belts.map((beltName, idx) => {
                    const visual = getBeltVisualStyle(beltName);
                    return (
                      <span
                        key={beltName}
                        className={styles.previewChip}
                        style={{
                          background: visual.bg,
                          borderColor: visual.border,
                          color: visual.text,
                        }}
                      >
                        <span className={styles.previewOrder}>#{idx + 1}</span>
                        <span>{beltName}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {belts.length > 0 && (
              <div className={styles.modeGroup}>
                <label className={`${styles.modeLabel} ${templateMode === 'append' ? styles.modeLabelActive : ''}`}>
                  <input
                    type="radio"
                    name="belt-template-mode"
                    checked={templateMode === 'append'}
                    onChange={() => setTemplateMode('append')}
                  />
                  <span className={styles.modeText}>
                    <span className={styles.modeTitle}>Thêm các cấp đai còn thiếu (Khuyên dùng)</span>
                    <span className={styles.modeHint}>Giữ nguyên danh sách hiện tại và học viên đang có đai.</span>
                  </span>
                </label>
                <label className={`${styles.modeLabel} ${templateMode === 'replace' ? styles.modeLabelActive : ''}`}>
                  <input
                    type="radio"
                    name="belt-template-mode"
                    checked={templateMode === 'replace'}
                    onChange={() => setTemplateMode('replace')}
                  />
                  <span className={styles.modeText}>
                    <span className={styles.modeTitle}>Thay thế toàn bộ danh sách cũ</span>
                    <span className={styles.modeHint}>Chỉ dùng được khi chưa có học viên nào gắn cấp đai cũ.</span>
                  </span>
                </label>
              </div>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={() => setIsTemplateOpen(false)} disabled={templateLoading}>
            Hủy
          </Button>
          <Button
            type="button"
            variant="primary"
            isLoading={templateLoading}
            onClick={handleApplyTemplate}
            leftIcon={<span className="material-icons-round" style={{ fontSize: 18 }}>check</span>}
          >
            Áp dụng mẫu {selectedTemplate?.name}
          </Button>
        </ModalFooter>
      </Modal>

      {/* Add / Edit Belt Modal */}
      <Modal isOpen={isAdding || Boolean(editingId)} onClose={loading ? () => {} : resetForm}>
        <ModalHeader title={editingId ? 'Chỉnh sửa cấp đai' : 'Thêm cấp đai mới'} onClose={loading ? () => {} : resetForm} />
        <ModalBody>
          {error && (
            <div className={styles.errorBox} role="alert">
              <span className="material-icons-round" style={{ fontSize: 18 }}>error_outline</span>
              <span>{error}</span>
            </div>
          )}
          <form id="belt-form" onSubmit={handleSubmit} className={styles.bulkForm}>
            {editingId ? (
              <>
                <Input
                  label="Tên cấp đai *"
                  required
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                  placeholder="Ví dụ: Đai vàng (Cấp 7), Đai đen 1 đẳng..."
                />
                <Input
                  label="Thứ tự hiển thị (từ thấp đến cao)"
                  type="number"
                  required
                  value={editFormData.display_order}
                  onChange={(e) => setEditFormData({ ...editFormData, display_order: parseInt(e.target.value, 10) || 0 })}
                  helperText="Cấp đai có thứ tự nhỏ hơn sẽ được xếp trước trong lộ trình thăng cấp"
                />
              </>
            ) : (
              <div className={styles.bulkForm}>
                <div className={styles.bulkHeader}>
                  <label className={styles.bulkLabel}>Danh sách tên cấp đai *</label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setBeltNames((prev) => [...prev, ''])}
                    disabled={loading}
                    leftIcon={<span className="material-icons-round" style={{ fontSize: 16 }}>add</span>}
                  >
                    Thêm dòng
                  </Button>
                </div>

                {beltNames.map((name, index) => (
                  <div key={index} className={styles.bulkRow}>
                    <div className={styles.bulkInput}>
                      <Input
                        required
                        value={name}
                        onChange={(e) => {
                          const newNames = [...beltNames];
                          newNames[index] = e.target.value;
                          setBeltNames(newNames);
                        }}
                        placeholder={`Tên cấp đai ${index + 1} (vd: Đai vàng (Cấp 7)...)`}
                        disabled={loading}
                      />
                    </div>
                    {beltNames.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const newNames = [...beltNames];
                          newNames.splice(index, 1);
                          setBeltNames(newNames);
                        }}
                        className={styles.removeRowBtn}
                        title="Xóa dòng này"
                        disabled={loading}
                      >
                        <span className="material-icons-round" style={{ fontSize: 18 }}>close</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </form>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={resetForm} disabled={loading}>
            Hủy
          </Button>
          <Button type="submit" form="belt-form" isLoading={loading} variant="primary">
            Lưu Cấp Đai
          </Button>
        </ModalFooter>
      </Modal>

      {/* Aligned Belt List */}
      {belts.length === 0 ? (
        <EmptyState
          title="Chưa có cấp đai nào"
          description="Chọn nhanh mẫu Taekwondo tiêu chuẩn hoặc tự thêm từng cấp đai cho trung tâm."
          icon="sports_martial_arts"
          action={
            <div className={styles.headerActions}>
              <Button variant="outline" onClick={handleOpenTemplates} leftIcon={<span className="material-icons-round">auto_awesome</span>}>
                Chọn mẫu Taekwondo
              </Button>
              <Button onClick={handleOpenAdd} leftIcon={<span className="material-icons-round">add</span>}>
                Thêm cấp đai ngay
              </Button>
            </div>
          }
        />
      ) : (
        <div className={styles.list}>
          <div className={styles.listHeader}>
            <div className={styles.headerCenter}>STT</div>
            <div>Cấp đai</div>
            <div className={styles.headerCenter}>Trạng thái</div>
            <div className={styles.headerRight}>Thao tác</div>
          </div>

          {belts.map((belt) => {
            const visual = getBeltVisualStyle(belt.name);
            return (
              <div key={belt.id} className={styles.beltRow}>
                <div className={styles.colOrder}>
                  <span className={styles.orderBadge}>#{belt.display_order}</span>
                </div>

                <div className={styles.colBelt}>
                  <div
                    className={styles.beltCapsule}
                    style={{
                      background: visual.bg,
                      borderColor: visual.border,
                      color: visual.text,
                    }}
                  >
                    <span className={styles.stripeGroup} aria-hidden="true">
                      {Array.from({ length: visual.stripeCount }, (_, idx) => (
                        <span
                          key={idx}
                          className={styles.stripeBar}
                          style={{ background: visual.stripe }}
                        />
                      ))}
                    </span>
                    <span className={styles.beltNameText}>{belt.name}</span>
                  </div>
                </div>

                <div className={styles.colStatus}>
                  <Badge variant={belt.is_active ? 'success' : 'default'}>
                    {belt.is_active ? 'Đang dùng' : 'Tạm ẩn'}
                  </Badge>
                </div>

                <div className={styles.colActions}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleEdit(belt)}
                    disabled={deletingId === belt.id}
                    leftIcon={<span className="material-icons-round" style={{ fontSize: 15 }}>edit</span>}
                  >
                    Sửa
                  </Button>
                  {deletingId === belt.id ? (
                    <Button type="button" variant="ghost" size="sm" disabled>
                      Đang xóa...
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={styles.btnDelete}
                      onClick={() => handleDelete(belt.id)}
                      disabled={deletingId !== null}
                      leftIcon={<span className="material-icons-round" style={{ fontSize: 15 }}>delete</span>}
                    >
                      Xóa
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
