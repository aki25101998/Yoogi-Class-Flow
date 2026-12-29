import { PageHeader } from './PageHeader';
import styles from './LoadingSkeleton.module.css';

interface LoadingSkeletonProps {
  label?: string;
  showHeader?: boolean;
  title?: string;
  variant?: 'list' | 'grid' | 'dashboard';
}

export function LoadingSkeleton({
  label = 'Đang tải trang…',
  showHeader = true,
  title,
  variant = 'list',
}: LoadingSkeletonProps) {
  const skeleton = (
    <div className={styles.loading} role="status">
      <p className={styles.label}>{label}</p>
      <div className={styles.skeleton} aria-hidden="true">
        {!title && showHeader && <div className={styles.heading} />}

        {variant === 'dashboard' && (
          <>
            <div className={styles.rows}>
              {Array.from({ length: 2 }, (_, index) => (
                <div key={index} className={styles.row}>
                  <span className={styles.marker} />
                  <span className={styles.textGroup}>
                    <span className={styles.line} />
                    <span className={styles.lineShort} />
                  </span>
                </div>
              ))}
            </div>
            <div className={styles.kpiGrid}>
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className={styles.kpiBar}>
                  <span className={styles.lineShort} />
                  <span className={styles.line} />
                </div>
              ))}
            </div>
          </>
        )}

        {variant === 'grid' && (
          <>
            <div className={styles.toolbar} />
            <div className={styles.grid}>
              {Array.from({ length: 3 }, (_, index) => (
                <div key={index} className={styles.card}>
                  <span className={styles.lineShort} />
                  <span className={styles.textGroup}>
                    <span className={styles.line} />
                    <span className={styles.lineShort} />
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        {variant === 'list' && (
          <>
            <div className={styles.toolbar} />
            <div className={styles.rows}>
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className={styles.row}>
                  <span className={styles.marker} />
                  <span className={styles.textGroup}>
                    <span className={styles.line} />
                    <span className={styles.lineShort} />
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );

  if (title) {
    return (
      <div className={styles.page}>
        <PageHeader title={title} />
        {skeleton}
      </div>
    );
  }

  return skeleton;
}
