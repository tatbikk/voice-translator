import { translator } from '@/i18n/translate';
import { PageHeader } from '@/components/ui/PageHeader';
import { Frame } from '@/components/shell/Frames';
import { NotificationList } from '@/components/shell/NotificationList';
import { listNotifications } from '@/server/notifications/service';
import { requirePage } from '@/server/permissions/guard';
import type { Metadata } from 'next';
import { screenMetadata } from '@/server/page-metadata';

export const generateMetadata = (): Promise<Metadata> => screenMetadata('screens.notifications');

export default async function NotificationsPage() {
  const context = await requirePage('notifications', 'notifications.view-own');
  const t = translator(context.locale);
  const items = await listNotifications(context.subject.userId);
  return (
    <Frame context={context}>
      <PageHeader title={t('screens.notifications')} />
      <NotificationList t={t} items={items} emptyKey="notifications.empty" />
    </Frame>
  );
}
