import { authorize } from '@mahkama/core';
import { z } from 'zod';
import { clock } from '@/server/clock';
import { translator } from '@/i18n/translate';
import { PageHeader } from '@/components/ui/PageHeader';
import { ListCut } from '@/components/ui/ListCut';
import { Frame } from '@/components/shell/Frames';
import { NotificationList } from '@/components/shell/NotificationList';
import { listCutLines } from '@/components/shell/list-cut-lines';
import { pageFrom } from '@/server/lists/paging';
import { notificationPage } from '@/server/notifications/service';
import { requirePage } from '@/server/permissions/guard';
import type { Metadata } from 'next';
import { screenMetadata } from '@/server/page-metadata';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.notifications');

/** The address of a page of the list, keeping the file it is filtered by. */
function hrefOf(page: number, file: string | undefined): string {
  const query = new URLSearchParams();
  if (file) query.set('file', file);
  if (page > 1) query.set('page', String(page));
  const text = query.toString();
  return text ? `/notifications?${text}` : '/notifications';
}

// «الإشعارات»: the user's own notifications, in pages (independent review IR-11);
// those of one file when the address names it (the link of the case page's tab).
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePage('notifications', 'notifications.view-own');
  const t = translator(context.locale);
  // The litigant's own space, as «الحساب الشخصي» knows it: the core's action on his own contact.
  const litigant = authorize(context.subject, 'litigant.verify-contact', { kind: 'own-contact', userId: context.subject.userId }, { mode: context.mode, demoToolsEnabled: context.demoToolsEnabled, now: clock.now() }).allowed;
  const params = await searchParams;
  const fileParam = Array.isArray(params.file) ? params.file[0] : params.file;
  const file = z.uuid().safeParse(fileParam).success ? fileParam : undefined;
  const page = await notificationPage(context.subject.userId, pageFrom(params.page), file);
  const cut = listCutLines(t, page, { list: t('screens.notifications'), hrefFor: (n) => hrefOf(n, file) });
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.notifications')} />
      {file ? (
        <p className="mb-4 text-sm">
          {t('notifications.filtered')} <a href="/notifications">{t('notifications.everyFile')}</a>
        </p>
      ) : null}
      <NotificationList t={t} items={page.rows} emptyKey="notifications.empty" litigantHelp={litigant} />
      <ListCut lines={cut} />
    </Frame>
  );
}
