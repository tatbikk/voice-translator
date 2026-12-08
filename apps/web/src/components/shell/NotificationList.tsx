import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { MarkReadButton } from '@/components/forms/MarkReadButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { NotificationItem } from '@/components/ui/NotificationItem';
import { notificationText } from '@/components/shell/notification-text';
import type { Translator } from '@/i18n/translate';
import type { NotificationView } from '@/server/notifications/service';

/** The user's notifications, as on «الإشعارات» and on the tab of the same name of a case page (the conception, line 164). */
export function NotificationList({ t, items, emptyKey }: { t: Translator; items: readonly NotificationView[]; emptyKey: string }) {
  if (items.length === 0) return <EmptyState text={t(emptyKey)} />;
  return (
    <ul className="max-w-3xl space-y-3">
      {items.map((n) => (
        <li key={n.id}>
          <NotificationItem
            kind={n.kind}
            kindLabel={t(`notificationKinds.${n.kind}`)}
            text={notificationText(t, n.templateKey, n.params)}
            when={
              <time dateTime={n.createdAt.toISOString()}>
                {t('common.dateTime', { date: formatMoroccoDate(n.createdAt), time: formatMoroccoTime(n.createdAt) })}
              </time>
            }
            read={n.read}
            readLabel={t('notifications.read')}
            action={
              <span className="flex flex-wrap gap-4">
                {n.targetPath ? <a href={n.targetPath}>{t('notifications.open')}</a> : null}
                {n.read ? null : <MarkReadButton id={n.id} label={t('notifications.markRead')} doneLabel={t('notifications.read')} />}
              </span>
            }
          />
        </li>
      ))}
    </ul>
  );
}
