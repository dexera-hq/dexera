//! Reports in D1 (`moderation::report_sql` has the statements).

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{
    D1Store, counted, id, number, optional, optional_text, optional_time, stored, text, time,
};
use crate::{
    chat::store::MessageRecord,
    clock::Timestamp,
    limits::Window,
    moderation::{
        AuditAction, Reason, report_sql as sql,
        reports::{
            Filed, Handling, NewReport, ReportKind, ReportNote, ReportReason, ReportRecord,
            ReportStatus, ReportStore, ReporterRecord, Subject, VIEW_RECORDED_FOR,
        },
        standing::Rank,
    },
    store::{AccountId, MessageId, ReportId, RoomId, StoreError, StoreResult},
};

#[derive(Deserialize)]
struct ReportRow {
    id: i64,
    kind: String,
    room_id: Option<String>,
    room_name: Option<String>,
    room_private: u8,
    message_id: Option<i64>,
    person_id: String,
    person_name: Option<String>,
    body: Option<String>,
    sent_at: Option<i64>,
    status: String,
    reports: u32,
    handled_by: Option<String>,
    handled_at: Option<i64>,
    note: Option<String>,
    created_at: i64,
    reasons: String,
    there: u8,
    own_room: u8,
}

impl ReportRow {
    fn into_record(self) -> StoreResult<ReportRecord> {
        let reasons: Vec<String> = serde_json::from_str(&self.reasons).map_err(|_| StoreError)?;
        Ok(ReportRecord {
            id: ReportId::from_stored(self.id)?,
            kind: stored(&self.kind, ReportKind::parse)?,
            room: self
                .room_id
                .as_deref()
                .map(RoomId::from_stored)
                .transpose()?,
            room_name: self.room_name,
            private: self.room_private == 1,
            message: self.message_id.map(MessageId::from_stored).transpose()?,
            person: AccountId::from_stored(&self.person_id)?,
            person_name: self.person_name,
            body: self.body,
            sent_at: self.sent_at.map(Timestamp::from_unix_ms),
            status: stored(&self.status, ReportStatus::parse)?,
            reports: self.reports,
            // Reasons this version does not know are left out.
            reasons: reasons
                .iter()
                .filter_map(|reason| ReportReason::parse(reason))
                .collect(),
            handled_by: self.handled_by,
            handled_at: self.handled_at.map(Timestamp::from_unix_ms),
            note: self.note,
            created_at: Timestamp::from_unix_ms(self.created_at),
            there: self.there == 1,
            own_room: self.own_room == 1,
        })
    }
}

#[derive(Deserialize)]
struct ReporterRow {
    username: Option<String>,
    account_id: String,
    reason: String,
    note: Option<String>,
    created_at: i64,
}

impl D1Store {
    async fn report_rows(
        &self,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> StoreResult<Vec<ReportRecord>> {
        let rows: Vec<ReportRow> = self.all("chat_reports", sql, values).await?;
        rows.into_iter().map(ReportRow::into_record).collect()
    }
}

#[async_trait]
impl ReportStore for D1Store {
    async fn file(&self, report: &NewReport, window: Window) -> StoreResult<Filed> {
        let key = report.key();
        let (statement, named, message) = match report.subject {
            Subject::Message { message } => (sql::REPORT_MESSAGE, number(message), number(message)),
            Subject::Person { person } => (sql::REPORT_PERSON, id(person), JsValue::NULL),
            Subject::Room {} => (sql::REPORT_ROOM, JsValue::NULL, JsValue::NULL),
        };
        let common = || {
            vec![
                text(&key),
                id(report.by),
                id(report.room),
                time(report.at),
                time(window.since()),
                JsValue::from(window.max()),
            ]
        };
        let mut statements = vec![
            (statement, [common(), vec![named]].concat()),
            (
                sql::REPORTER,
                [
                    common(),
                    vec![
                        text(report.reason.as_str()),
                        optional_text(report.note.as_ref().map(ReportNote::as_str)),
                        message.clone(),
                    ],
                ]
                .concat(),
            ),
        ];
        if !message.is_null() {
            statements.push((
                sql::MARK_REPORTED,
                vec![id(report.room), message, time(report.at)],
            ));
        }
        let results = self.batch("file_chat_report", statements).await?;
        if Self::changed(&results, 1, "file_chat_report")? > 0 {
            return Ok(Filed::Done);
        }
        let made = self
            .finds(
                "chat_reported",
                sql::REPORTED,
                vec![text(&key), id(report.by), time(report.at)],
            )
            .await?;
        if made {
            return Ok(Filed::Done);
        }
        let full = self
            .full(
                &window,
                counted!("chat_reporters", "account_id = ?3"),
                vec![id(report.by)],
            )
            .await?;
        Ok(full.map_or(Filed::NotThere, Filed::Refused))
    }

    async fn queue(
        &self,
        viewer: AccountId,
        closed: bool,
        before: ReportId,
        limit: u32,
    ) -> StoreResult<Vec<ReportRecord>> {
        self.report_rows(
            if closed {
                sql::QUEUE_CLOSED
            } else {
                sql::QUEUE_OPEN
            },
            vec![id(viewer), number(before), JsValue::from(limit)],
        )
        .await
    }

    async fn report(
        &self,
        viewer: AccountId,
        report: ReportId,
    ) -> StoreResult<Option<ReportRecord>> {
        let rows = self
            .report_rows(sql::ONE, vec![id(viewer), number(report)])
            .await?;
        Ok(rows.into_iter().next())
    }

    async fn reporters(&self, report: ReportId, limit: u32) -> StoreResult<Vec<ReporterRecord>> {
        let rows: Vec<ReporterRow> = self
            .all(
                "chat_reporters",
                sql::REPORTERS,
                vec![number(report), JsValue::from(limit)],
            )
            .await?;
        rows.into_iter()
            .map(|row| {
                Ok(ReporterRecord {
                    account: AccountId::from_stored(&row.account_id)?,
                    name: row.username,
                    reason: ReportReason::parse(&row.reason).unwrap_or(ReportReason::Other),
                    note: row.note,
                    at: Timestamp::from_unix_ms(row.created_at),
                })
            })
            .collect()
    }

    async fn in_room(
        &self,
        viewer: AccountId,
        room: RoomId,
        rank: Rank,
        limit: u32,
    ) -> StoreResult<Vec<ReportRecord>> {
        self.report_rows(
            sql::IN_ROOM,
            vec![
                id(viewer),
                id(room),
                JsValue::from(rank as u8),
                JsValue::from(limit),
            ],
        )
        .await
    }

    async fn handle(&self, handling: &Handling) -> StoreResult<bool> {
        let claim = id(uuid::Uuid::new_v4());
        let authority = handling.authority.authority().ok_or(StoreError)?;
        let mut statements = vec![(
            sql::REPORT_CLAIM,
            vec![
                claim.clone(),
                text(handling.action.as_str()),
                text(authority.as_str()),
                id(handling.by),
                number(handling.report),
                text(handling.from.as_str()),
                time(handling.at),
                text(&handling.seen),
                optional_text(handling.note.as_ref().map(Reason::as_str)),
            ],
        )];
        if let Some(to) = handling.to {
            let closed = to != ReportStatus::Open;
            statements.push((
                sql::SET_STATUS,
                vec![
                    claim.clone(),
                    number(handling.report),
                    text(to.as_str()),
                    optional(closed.then_some(handling.by), id),
                    optional_time(closed.then_some(handling.at)),
                    optional_text(handling.note.as_ref().map(Reason::as_str)),
                ],
            ));
            statements.push((
                sql::MARK_HANDLED,
                vec![claim, number(handling.report), time(handling.at)],
            ));
        }
        let results = self.batch("handle_chat_report", statements).await?;
        if Self::changed(&results, 0, "handle_chat_report")? > 0 {
            return Ok(true);
        }
        if handling.action != AuditAction::ViewReport {
            return Ok(false);
        }
        // Recorded already this hour.
        self.finds(
            "chat_report_viewed",
            sql::VIEWED,
            vec![
                number(handling.report),
                id(handling.by),
                time(handling.at - VIEW_RECORDED_FOR),
            ],
        )
        .await
    }

    async fn context(
        &self,
        room: RoomId,
        message: MessageId,
        viewer: AccountId,
        around: u32,
    ) -> StoreResult<Vec<MessageRecord>> {
        self.messages_around(room, message, viewer, around).await
    }

    async fn expire(&self, closed_before: Timestamp, made_before: Timestamp) -> StoreResult<()> {
        self.changes(
            "expire_chat_reports",
            sql::EXPIRE,
            vec![time(closed_before), time(made_before)],
        )
        .await
        .map(drop)
    }
}
