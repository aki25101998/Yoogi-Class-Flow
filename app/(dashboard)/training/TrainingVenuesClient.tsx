'use client';

import { useState, useRef } from 'react';
import { NavigationLink as Link } from '@/app/components/ui/NavigationLink';
import { LoadError } from '@/app/components/ui/LoadError';
import { useQueryClient } from '@tanstack/react-query';
import { useDashboardContext } from '../DashboardProvider';
import { useTrainingManagement } from '@/hooks/useTrainingManagement';
import { 
  addVenueAction, 
  updateVenueAction, 
  uploadVenueImageAction, 
  importVenuesBatchAction 
} from './actions';
import dynamic from 'next/dynamic';

const ImportModal = dynamic(() => import('@/app/components/excel/ImportModal').then(mod => mod.ImportModal), { ssr: false });
const ExportButton = dynamic(() => import('@/app/components/excel/ExportButton').then(mod => mod.ExportButton), { ssr: false });
import { VenuesImportDef, VenuesExportDef } from '@/services/excel/definitions/venues.def';
import styles from './TrainingVenues.module.css';

import { PageHeader } from '@/app/components/ui/PageHeader';
import { Button } from '@/app/components/ui/Button';
import { Input, Select } from '@/app/components/ui/Input';
import { EmptyState } from '@/app/components/ui/EmptyState';
import { Badge } from '@/app/components/ui/Badge';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '@/app/components/ui/Modal';

export default function TrainingVenuesClient() {
  const { context } = useDashboardContext();
  const organizationId = context?.organization?.id;
  const currentUserRole = context?.membership?.role;
  const isAdminOrOwner = currentUserRole === 'admin' || currentUserRole === 'owner';

  const { venues, isVenuesLoading, venuesError, retryVenues, isVenuesFetching } = useTrainingManagement(organizationId);
  const queryClient = useQueryClient();

  const [isAdding, setIsAdding] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  
  // Form State
  const [formData, setFormData] = useState({ 
    name: '', 
    address: '', 
    status: 'active', 
    image_url: '', 
    image_position: '50% 50%' 
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const resetForm = () => {
    setFormData({ name: '', address: '', status: 'active', image_url: '', image_position: '50% 50%' });
    setImageFile(null);
    setImagePreview(null);
    setIsAdding(false);
    setEditingId(null);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['training', organizationId] });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        setError('Kích thước ảnh không được vượt quá 5MB');
        return;
      }
      if (!file.type.startsWith('image/')) {
        setError('Vui lòng chọn file hình ảnh (JPG, PNG, WEBP)');
        return;
      }

      setImageFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
      setError('');
    }
  };

  const handleRemoveImage = (e: React.MouseEvent) => {
    e.stopPropagation();
    setImageFile(null);
    setImagePreview(null);
    setFormData(prev => ({ ...prev, image_url: '' }));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.name.trim()) {
      setError('Vui lòng nhập tên địa điểm');
      return;
    }

    setLoading(true);
    
    if (editingId) {
      const res = await updateVenueAction(editingId, {
        name: formData.name,
        address: formData.address,
        status: formData.status,
        image_url: formData.image_url,
        image_position: formData.image_position
      });

      if (!res.success) {
        setLoading(false);
        setError(res.error || 'Lỗi khi cập nhật địa điểm');
        return;
      }

      if (imageFile) {
        const uploadData = new FormData();
        uploadData.append('image', imageFile);
        const uploadRes = await uploadVenueImageAction(editingId, uploadData);
        if (!uploadRes.success) {
          setLoading(false);
          setError(uploadRes.error || 'Lỗi khi tải ảnh lên');
          return;
        }
      }

      setLoading(false);
      resetForm();
      handleSuccess();
    } else {
      const res = await addVenueAction({
        name: formData.name,
        address: formData.address,
        status: formData.status,
        image_url: formData.image_url,
        image_position: formData.image_position
      });

      if (!res.success) {
        setLoading(false);
        setError(res.error || 'Lỗi khi thêm địa điểm mới');
        return;
      }

      if (imageFile && res.venueId) {
        const uploadData = new FormData();
        uploadData.append('image', imageFile);
        const upload = await uploadVenueImageAction(res.venueId, uploadData);
        if (!upload.success) {
          handleSuccess();
          setEditingId(res.venueId);
          setIsAdding(false);
          setLoading(false);
          setError(upload.error || 'Đã tạo cơ sở. Hãy thử tải lại ảnh.');
          return;
        }
      }

      setLoading(false);
      resetForm();
      handleSuccess();
    }
  };

  const handleEdit = (venue: any) => {
    setEditingId(venue.id);
    setFormData({
      name: venue.name,
      address: venue.address || '',
      status: venue.status || 'active',
      image_url: venue.image_url || '',
      image_position: venue.image_position || '50% 50%'
    });
    setImageFile(null);
    setImagePreview(venue.image_url || null);
    setIsAdding(false);
  };

  const imagePosition = Number.parseFloat(formData.image_position.split(' ')[1]);

  return (
    <div className="flex-col gap-6">
      <PageHeader 
        title="Cơ sở và lớp học"
        primaryAction={isAdminOrOwner ? <Button onClick={() => setIsAdding(true)}>Thêm cơ sở</Button> : undefined}
      />

      {isAdminOrOwner && <details>
        <summary>Thao tác khác</summary>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setShowImport(true)}>Nhập Excel</Button>
          <ExportButton data={venues} definition={VenuesExportDef} />
        </div>
      </details>}

      {showImport && (
        <ImportModal
          isOpen={showImport}
          onClose={() => setShowImport(false)}
          definition={VenuesImportDef}
          existingRecords={venues}
          onImport={importVenuesBatchAction}
        />
      )}

      {/* ═══════════════════════════════════════════════════════
          MODAL: THÊM / SỬA ĐỊA ĐIỂM
          ═══════════════════════════════════════════════════════ */}
      <Modal isOpen={isAdding || !!editingId} onClose={loading ? () => {} : resetForm}>
        <ModalHeader title={editingId ? 'Sửa thông tin địa điểm' : 'Thêm địa điểm mới'} onClose={loading ? () => {} : resetForm} />
        <ModalBody>
          {error && (
            <div className="bg-danger-bg border border-danger text-danger px-4 py-3 rounded-md text-sm mb-5 flex items-center gap-2">
              <span className="material-icons-round text-lg">error_outline</span>
              <span>{error}</span>
            </div>
          )}
          <form id="venue-form" onSubmit={handleSubmit} style={{ display: 'grid', gap: '18px' }}>
            {/* Ảnh điểm tập */}
            <div className={styles.modalImageSection}>
              <label className={styles.modalImageLabel}>Hình ảnh địa điểm / Nơi tập luyện</label>
              <div className={styles.modalImagePreviewBox}>
                {imagePreview ? (
                  <>
                    <img 
                      src={imagePreview} 
                      alt="Preview" 
                      className={styles.modalImagePreviewImg}
                      style={{ objectPosition: formData.image_position || '50% 50%' }}
                    />
                    <button 
                      type="button" 
                      className={styles.modalImageRemoveBtn}
                      onClick={handleRemoveImage}
                      title="Gỡ ảnh"
                    >
                      <span className="material-icons-round" style={{ fontSize: 18 }}>close</span>
                    </button>
                  </>
                ) : (
                  <div className={styles.modalImageEmptyState}>
                    <span className={`material-icons-round ${styles.modalImageEmptyIcon}`}>add_photo_alternate</span>
                    <div>Tải ảnh nơi tập luyện (Võ đường, Sân tập, Cơ sở)</div>
                    <div className={styles.modalImageHelp}>Định dạng JPG, PNG, WEBP (Tối đa 5MB)</div>
                  </div>
                )}
              </div>
              <Button type="button" variant="outline" disabled={loading} onClick={() => fileInputRef.current?.click()}>{imagePreview ? 'Đổi ảnh' : 'Chọn ảnh'}</Button>
              {imagePreview && <label className={styles.sliderContainer}>
                <span>Căn ảnh theo chiều dọc</span>
                <input className={styles.rangeSlider} type="range" min="0" max="100"
                  value={Number.isFinite(imagePosition) ? imagePosition : 50}
                  onChange={event => setFormData(previous => ({ ...previous, image_position: `50% ${event.target.value}%` }))} />
              </label>}
              <input 
                type="file"
                ref={fileInputRef}
                onChange={handleFileSelect}
                accept="image/jpeg,image/png,image/webp"
                style={{ display: 'none' }}
              />
            </div>

            <Input 
              label="Tên địa điểm *" 
              required 
              value={formData.name} 
              onChange={e => setFormData({...formData, name: e.target.value})} 
              placeholder="VD: CC Riverside, Võ Đường Lam Sơn..."
            />
            <Input 
              label="Địa chỉ" 
              value={formData.address} 
              onChange={e => setFormData({...formData, address: e.target.value})} 
              placeholder="VD: Tầng 3, Tòa nhà A, Số 123..."
            />
            <Select 
              label="Trạng thái"
              value={formData.status} 
              onChange={e => setFormData({...formData, status: e.target.value})} 
              options={[
                { value: 'active', label: 'Hoạt động' },
                { value: 'inactive', label: 'Ngừng hoạt động' }
              ]}
            />
          </form>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={resetForm} disabled={loading}>Hủy</Button>
          <Button type="submit" form="venue-form" isLoading={loading} variant="primary">Lưu</Button>
        </ModalFooter>
      </Modal>

      {/* ═══════════════════════════════════════════════════════
          VENUE LIST / CARDS GRID
          ═══════════════════════════════════════════════════════ */}
      {venuesError ? (
        <LoadError title="Không tải được danh sách cơ sở" retry={() => void retryVenues()} retrying={isVenuesFetching} />
      ) : isVenuesLoading ? (
        <div className={styles.venuesGrid} role="status" aria-label="Đang tải danh sách cơ sở">
          {[1, 2, 3].map(i => (
            <div key={i} className={`${styles.venueCard} animate-pulse`} style={{ height: 380 }}>
              <div style={{ height: 210, background: 'var(--surface-hover)' }} />
              <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ height: 24, background: 'var(--surface-hover)', borderRadius: 'var(--radius-sm)', width: '60%' }} />
                <div style={{ height: 14, background: 'var(--surface-hover)', borderRadius: 'var(--radius-sm)', width: '85%' }} />
                <div style={{ height: 56, background: 'var(--surface-hover)', borderRadius: 'var(--radius-xl)' }} />
                <div style={{ height: 36, background: 'var(--surface-hover)', borderRadius: 'var(--radius-full)', marginTop: 'auto' }} />
              </div>
            </div>
          ))}
        </div>
      ) : venues.length === 0 ? (
        <EmptyState 
          title="Chưa có địa điểm nào" 
          description="Hệ thống cần ít nhất một địa điểm để bắt đầu tạo lớp học." 
          icon="domain"
          action={isAdminOrOwner ? <Button onClick={() => setIsAdding(true)}>Thêm cơ sở</Button> : undefined}
        />
      ) : (
        <div className={styles.venuesGrid}>
          {venues.map((venue: any) => {
            const imagePosition = venue.image_position || '50% 50%';

            return (
              <div key={venue.id} className={styles.venueCard}>
                {/* ── Photo Banner ── */}
                <div className={styles.venueImageContainer}>
                  {venue.image_url ? (
                    <img 
                      src={venue.image_url} 
                      alt={venue.name} 
                      className={styles.venueImage} 
                      style={{ objectPosition: imagePosition }}
                    />
                  ) : (
                    <div className={styles.venuePlaceholder}>
                      <span className={`material-icons-round ${styles.venuePlaceholderWatermark}`}>sports_martial_arts</span>
                      <div className={styles.venuePlaceholderBadge}>
                        <span className="material-icons-round" style={{ fontSize: 18, color: 'var(--primary)' }}>location_city</span>
                        <span>Võ Đường / Điểm Tập</span>
                      </div>
                    </div>
                  )}

                  <div className={styles.venueGradientFade} />

                  {/* Status Indicator Pill (Top Left) */}
                  <div className={styles.venueStatusPill}>
                    <span 
                      className={`${styles.statusIndicatorDot} ${
                        venue.status === 'active' 
                          ? styles.statusIndicatorDotActive 
                          : styles.statusIndicatorDotInactive
                      }`} 
                    />
                    <span>{venue.status === 'active' ? 'Đang hoạt động' : 'Tạm dừng'}</span>
                  </div>

                </div>

                {/* ── Card Body with Quiz-App Refined Typography ── */}
                <div className={styles.venueBody}>
                  {/* Watermark in background */}
                  <span className={`material-icons-round ${styles.cardWatermark}`}>sports_martial_arts</span>

                  {/* Category Pill Tag */}
                  <div className={styles.venueCategoryRow}>
                    <div className={styles.venueCategoryTag}>
                      <span className="material-icons-round" style={{ fontSize: 12 }}>stars</span>
                      <span>CƠ SỞ ĐÀO TẠO</span>
                    </div>
                  </div>

                  {/* Prominent Venue Title */}
                  <div className={styles.venueTitleRow}>
                    <Link href={`/training/${venue.id}`} className={styles.venueName} title={venue.name}>
                      {venue.name}
                    </Link>
                  </div>



                  {/* Two-Tone Bento Athletic Stat Chips */}
                  <div className={styles.venueStatsRow}>
                    <div className={styles.statChipTeal}>
                      <div className={`${styles.statChipHeader} ${styles.statChipHeaderTeal}`}>
                        <span className="material-icons-round" style={{ fontSize: 15 }}>sports_martial_arts</span>
                        <span>LỚP ĐANG DẠY</span>
                      </div>
                      <div className={styles.statChipValue}>
                        <span className={styles.statNumberTeal}>{venue.activeClassesCount}</span>
                        <span className={styles.statUnit}>lớp</span>
                      </div>
                    </div>

                    <div className={styles.statChipOrange}>
                      <div className={`${styles.statChipHeader} ${styles.statChipHeaderOrange}`}>
                        <span className="material-icons-round" style={{ fontSize: 15 }}>groups</span>
                        <span>VÕ SINH</span>
                      </div>
                      <div className={styles.statChipValue}>
                        <span className={styles.statNumberOrange}>{venue.totalStudentsCount}</span>
                        <span className={styles.statUnit}>học viên</span>
                      </div>
                    </div>
                  </div>

                  {/* Footer Action Buttons */}
                  <div className={styles.venueFooter}>
                    {isAdminOrOwner && (
                      <button 
                        type="button"
                        className={styles.btnEditVenue}
                        onClick={() => handleEdit(venue)}
                        title="Chỉnh sửa thông tin"
                      >
                        <span className="material-icons-round" style={{ fontSize: 16 }}>edit</span>
                        <span>Sửa</span>
                      </button>
                    )}
                    <Link href={`/training/${venue.id}`} className={styles.btnDetailsVenue}>
                      <span>Xem chi tiết cơ sở</span>
                      <span className={`material-icons-round ${styles.btnDetailsArrow}`}>arrow_forward</span>
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
