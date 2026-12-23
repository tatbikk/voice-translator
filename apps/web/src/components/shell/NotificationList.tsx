import { formatMoroccoDate, formatMoroccoTime } from '@mahkama/core';
import { MarkReadButton } from '@/components/forms/MarkReadButton';
import { EmptyState } from '@/components/ui/EmptyState';
import { NotificationItem } from '@/components/ui/NotificationItem';
import { litigantNoticeKey } from '@/components/shell/litigant-texts';
import { notificationText } from '@/components/shell/notification-text';
import type { Translator } from '@/i18n/translate';
import type { NotificationView } from '@/server/notifications/service';

/** The user's notifications, as on «الإشعارات» and on the tab of the same name of a case page (the conception, line 164). */
export function NotificationList({ t, items, emptyKey, litigantHelp = false }: {
  t: Translator;
  items: readonly NotificationView[];
  emptyKey: string;
  /** a litigant reads, under each notification, the fixed text that explains it (lot 4ك) */
  litigantHelp?: boolean;
}) {
  if (items.length === 0) return <EmptyState text={t(emptyKey)} />;
  const explained = (templateKey: string) => (litigantHelp ? litigantNoticeKey(templateKey) : null);
  return (
    <>
    {items.some((n) => explained(n.templateKey)) ? <p className="mb-3 max-w-3xl text-sm text-text-muted">{t('litigant.provisional')}</p> : null}
    <ul className="max-w-3xl space-y-3">
      {items.map((n) => {
        const notice = explained(n.templateKey);
        return (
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
          {notice ? (
            <details className="mt-1 px-2 text-sm">
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold">{t('litigant.notice.title')}</summary>
              <p>{t(notice)}</p>
            </details>
          ) : null}
        </li>
        );
      })}
    </ul>
    </>
  );
}
