'use client';

import type { ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import Link, { useLinkStatus } from 'next/link';

function NavigationFeedback() {
  const { pending } = useLinkStatus();
  if (!pending) return null;

  return createPortal(
    <div className="navigation-progress" role="status" aria-label="Đang mở trang" />,
    document.body,
  );
}

export function NavigationLink({ children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props}>
      {children}
      <NavigationFeedback />
    </Link>
  );
}
