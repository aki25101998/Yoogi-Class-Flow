'use client';

import { Button } from './Button';
import { EmptyState } from './EmptyState';

export function LoadError({ title = 'Không tải được dữ liệu', retry, retrying = false }: {
  title?: string;
  retry: () => void;
  retrying?: boolean;
}) {
  return (
    <section aria-live="polite" aria-busy={retrying}>
      <EmptyState compact icon="error_outline" title={title} description="Hãy thử tải lại dữ liệu."
        action={<Button type="button" variant="secondary" onClick={retry} isLoading={retrying}>Thử lại</Button>} />
    </section>
  );
}
