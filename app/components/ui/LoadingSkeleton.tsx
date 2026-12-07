import styles from './LoadingSkeleton.module.css';

export function LoadingSkeleton({ label = 'Đang tải trang…', showHeader = true }: {
  label?: string;
  showHeader?: boolean;
}) {
  return (
    <div className={styles.loading} role="status">
      <p className={styles.label}>{label}</p>
      <div className={styles.skeleton} aria-hidden="true">
        {showHeader && <div className={styles.heading} />}
        <div className={styles.toolbar} />
        <div className={styles.rows}>
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className={styles.row}>
              <span className={styles.marker} />
              <span className={styles.line} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
