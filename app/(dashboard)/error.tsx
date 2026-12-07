'use client';

import { useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { LoadError } from '@/app/components/ui/LoadError';

export default function DashboardError({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const [retrying, startTransition] = useTransition();

  useEffect(() => { console.error(error); }, [error]);

  return <LoadError title="Không mở được trang" retrying={retrying} retry={() => startTransition(() => {
    router.refresh();
    reset();
  })} />;
}
