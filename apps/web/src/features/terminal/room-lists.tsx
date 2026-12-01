"use client";

import type { ChatRoom, MessageId, ReportId, RoomPerson } from "@dexera/api-client";
import { useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { PersonRow, type Someone } from "@/components/moderation/person";
import { Reason } from "@/components/moderation/reason";
import { PeopleSample, ReportsSample } from "@/components/moderation/samples";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import { leaveIfSignedOut } from "@/lib/login";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { fetchPeople, fetchRoomReports, removeMessage } from "./api";
import { Standing } from "./room-person";

/** Everyone the room lists, by what they are and how they stand. Choosing one opens their card. */
export function People({
  room,
  onPerson,
}: {
  room: ChatRoom;
  onPerson: (person: Someone) => void;
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPeople(room.id, signal),
    "The room's people could not load.",
  );
  return (
    <FetchedView state={state} label="Loading people" sample={<PeopleSample />} onRetry={reload}>
      {({ people }) =>
        GROUPS.map(({ title, has }) => {
          const members = people.filter(has);
          if (members.length === 0) return null;
          return (
            <section key={title} aria-label={title}>
              <h3 className={list.group}>
                {title} · {members.length}
              </h3>
              <ul className={`${list.list} ${list.bleed}`}>
                {members.map((person) => (
                  <li key={person.id}>
                    <PersonRow person={person} you={person.you} onOpen={() => onPerson(person)}>
                      <Standing person={person} />
                    </PersonRow>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      }
    </FetchedView>
  );
}

const out = (person: RoomPerson) => person.shut_out != null;
const GROUPS: readonly { title: string; has: (person: RoomPerson) => boolean }[] = [
  { title: "Runs the room", has: (person) => !out(person) && person.role !== "member" },
  {
    title: "Timed out",
    has: (person) => !out(person) && person.role === "member" && person.timed_out_until_ms != null,
  },
  {
    title: "Members",
    has: (person) => !out(person) && person.role === "member" && person.timed_out_until_ms == null,
  },
  { title: "Kept out", has: out },
];

/** Open reports of messages here, each with its bin and a way to its author. */
export function Reports({
  room,
  onPerson,
  onRemoved,
}: {
  room: ChatRoom;
  onPerson: (person: Someone) => void;
  onRemoved: (message: MessageId) => void;
}) {
  const { state, reload, replace } = useFetched(
    (signal) => fetchRoomReports(room.id, signal),
    "Reports could not load.",
  );
  const [problem, setProblem] = useState<string | null>(null);
  const remove = async (report: ReportId, message: MessageId) => {
    setProblem(null);
    try {
      await removeMessage(room.id, message);
      onRemoved(message);
      replace((page) => ({
        ...page,
        reports: page.reports.map((item) =>
          item.id === report ? { ...item, message_there: false } : item,
        ),
      }));
    } catch (error) {
      if (!leaveIfSignedOut(error))
        setProblem(failureMessage(error, "The message wasn't deleted."));
    }
  };
  return (
    <FetchedView state={state} label="Loading reports" sample={<ReportsSample />} onRetry={reload}>
      {({ reports, has_more }) =>
        reports.length === 0 ? (
          <p className={list.nothing}>No reported messages.</p>
        ) : (
          <div className={list.stack}>
            {problem && <Alert tone="danger" title={problem} />}
            <ul className={list.list} aria-label="Reported messages">
              {reports.map((report) => (
                <li key={report.id} className={list.report}>
                  <div className={list.reportHead}>
                    <PersonRow
                      person={{ name: report.person }}
                      label={`About ${report.person}`}
                      className={list.bleed}
                      onOpen={() => onPerson({ id: report.person_id, name: report.person })}
                    >
                      <span className={list.badges}>
                        {report.reasons.map((reason) => (
                          <Reason key={reason} reason={reason} />
                        ))}
                        {report.reports > 1 && (
                          <span className={list.detail}>{report.reports} people</span>
                        )}
                      </span>
                    </PersonRow>
                    {report.message_there && report.message != null && (
                      <Bin report={report.id} message={report.message} onRemove={remove} />
                    )}
                  </div>
                  <blockquote
                    className={list.quote}
                    data-gone={report.message_there ? undefined : ""}
                  >
                    {report.body}
                  </blockquote>
                  {!report.message_there && <p className={list.detail}>Deleted</p>}
                </li>
              ))}
            </ul>
            {has_more && <p className={list.empty}>Only the newest reports are shown.</p>}
          </div>
        )
      }
    </FetchedView>
  );
}

function Bin({
  report,
  message,
  onRemove,
}: {
  report: ReportId;
  message: MessageId;
  onRemove: (report: ReportId, message: MessageId) => Promise<void>;
}) {
  return (
    <DeleteButton
      size="sm"
      variant="ghost"
      label="Delete message"
      confirmLabel="Delete for everyone"
      onConfirm={() => void onRemove(report, message)}
    />
  );
}
