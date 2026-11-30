import type { ReactNode } from 'react';
import { DocsShell } from '@/components/docs/shell';
import { Header } from '@/components/site/header';
import { MotionProvider } from '@/components/site/motion';
import { Notifications } from '@/components/site/notifications';
import { source } from '@/lib/docs-source';
import { NOTIFICATION_CENTER_DOCS_PATH } from '@/lib/site';

/**
 * The kit's documentation: the shared header and the quiet docs shell, no sky. The page-level
 * Toaster (Notifications) is here because the Toaster's demo blocks show through its controller;
 * on the notification center's page that controller has a center of its own.
 */
export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <MotionProvider>
      <Notifications centerPath={NOTIFICATION_CENTER_DOCS_PATH}>
        <Header />
        <DocsShell tree={source.getPageTree()}>{children}</DocsShell>
      </Notifications>
    </MotionProvider>
  );
}
