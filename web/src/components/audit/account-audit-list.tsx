import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { AuditEvent, AuditUser } from "@/api/generated";
import { describeAuditEventType } from "@/components/audit/event-types";
import { formatDate } from "@/i18n/format";

interface AccountAuditListProps {
  events: AuditEvent[];
  /** The id of the user whose events these are, who is never named. */
  userId: number;
  /** The timezone of the user, in which the times are shown. */
  timeZone: string | null;
  "aria-labelledby": string;
}

/**
 * The audit events of a user, in the order given, each with the icon of its
 * category, its type, its time, its count and last occurrence when it is
 * aggregated, the other user or the system it involves, and its client.
 */
export function AccountAuditList({
  events,
  userId,
  timeZone,
  "aria-labelledby": labelledBy,
}: AccountAuditListProps) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language;
  const formatTime = (time: string) =>
    formatDate(new Date(time), lng, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timeZone ?? undefined,
    });

  return (
    <ol aria-labelledby={labelledBy} className="flex flex-col divide-y">
      {events.map((event) => {
        const { categoryLabel, Icon, label, unknownSender } =
          describeAuditEventType(t, event.type);
        const otherParty = otherPartyLabel(t, event, userId, unknownSender);
        const agent = agentLabel(t, event);

        return (
          <li key={event.id} className="flex gap-3 py-3">
            <Icon
              role="img"
              aria-label={categoryLabel}
              className="mt-0.5 size-5 shrink-0 text-muted-foreground"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-medium">{label}</span>
                <time
                  dateTime={event.occurredAt}
                  className="text-sm text-muted-foreground"
                >
                  {formatTime(event.occurredAt)}
                </time>
              </div>
              {event.count > 1 && (
                <span className="text-sm text-muted-foreground">
                  {t("securityActivity.aggregated", {
                    count: event.count,
                    date: formatTime(event.lastAt),
                  })}
                </span>
              )}
              {(otherParty !== undefined ||
                event.clientIp !== undefined ||
                agent !== undefined) && (
                <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                  {otherParty !== undefined && <span>{otherParty}</span>}
                  {event.clientIp !== undefined && (
                    <code className="font-mono">{event.clientIp}</code>
                  )}
                  {agent !== undefined && <span>{agent}</span>}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The name of `user`, or that they were deleted. */
function userName(t: TFunction, user: AuditUser) {
  return user.deleted || user.username === undefined
    ? t("securityActivity.deletedUser")
    : user.username;
}

/**
 * Names who else than the user `userId` the event involves: another user who
 * acted, the system when no one did, or another user the event is about.
 * Undefined when the event involves the user alone, or when its missing actor
 * is an unknown sender rather than the system.
 */
function otherPartyLabel(
  t: TFunction,
  event: AuditEvent,
  userId: number,
  unknownSender: boolean,
) {
  const { actor, subject } = event;
  if (actor === undefined) {
    return unknownSender ? undefined : t("securityActivity.bySystem");
  }
  if (actor.id !== userId) {
    return t("securityActivity.by", { user: userName(t, actor) });
  }
  if (subject !== undefined && subject.id !== userId) {
    return t("securityActivity.about", { user: userName(t, subject) });
  }
  return undefined;
}

/** The browser and the device of the client of the event, as far as known. */
function agentLabel(t: TFunction, { browser, device }: AuditEvent) {
  if (browser !== undefined && device !== undefined) {
    return t("securityActivity.browserOnDevice", { browser, device });
  }
  return browser ?? device;
}
