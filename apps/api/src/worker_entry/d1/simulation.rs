//! The chat simulation in D1.

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{
    D1Store, avatar,
    chat::{NOTIFY_MENTIONS, mention_values, next_revision},
    failed, number, text, time,
};
use crate::{
    chat::Mentions,
    clock::Timestamp,
    mock::chat::{Event, SeedPerson, SeedRoom, Seeded, SimulationStore, Target},
    moderation::sql::may_speak,
    store::{AccountId, RoomId, StoreError, StoreResult},
};

#[derive(Deserialize)]
struct IdText {
    id: String,
}

#[derive(Deserialize)]
struct SeededPersonRow {
    id: String,
    avatar_id: Option<String>,
}

#[derive(Deserialize)]
struct PlayedRow {
    until_at: i64,
}

/// Whether the claim (`?1` room, `?2` claim) is the one that last played the room.
macro_rules! claimed {
    () => {
        "EXISTS (SELECT 1 FROM chat_simulation WHERE room_id = ?1 AND claim = ?2)"
    };
}

/// The live message (`?3` id, or `?4` author and `?5` time) a simulated event points at, in
/// room `?1`.
macro_rules! target {
    () => {
        "room_id = ?1 AND deleted_at IS NULL \
         AND (id = ?3 OR (?3 IS NULL AND author_id = ?4 AND created_at = ?5))"
    };
}

fn target_values(target: Target) -> [JsValue; 3] {
    match target {
        Target::Message(id) => [number(id), JsValue::NULL, JsValue::NULL],
        Target::Said { author, at } => [JsValue::NULL, text(&author.to_string()), time(at)],
    }
}

#[async_trait]
impl SimulationStore for D1Store {
    async fn seed(
        &self,
        people: &[SeedPerson],
        rooms: &[SeedRoom],
        now: Timestamp,
    ) -> StoreResult<Seeded> {
        let mut statements: Vec<(&'static str, Vec<JsValue>)> = Vec::new();
        for person in people {
            statements.push((
                "INSERT INTO accounts (id, email, created_at, username, username_key) \
                 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
                vec![
                    text(&person.id.to_string()),
                    text(&person.email),
                    time(now),
                    text(person.username.as_str()),
                    text(&person.username.key()),
                ],
            ));
        }
        for room in rooms {
            statements.push((
                "INSERT INTO chat_rooms \
                   (id, name, name_key, owner_id, password_digest, created_at) \
                 SELECT ?1, ?2, ?3, ?4, NULL, ?5 \
                 WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?4) \
                 ON CONFLICT DO NOTHING",
                vec![
                    text(&room.id.to_string()),
                    text(room.name.as_str()),
                    text(&room.name.key()),
                    text(&room.owner.to_string()),
                    time(now),
                ],
            ));
        }
        self.batch("seed_chat_simulation", statements).await?;
        let ids = |values: Vec<String>| text(&serde_json::Value::from(values).to_string());
        let people_rows: Vec<SeededPersonRow> = self
            .all(
                "seeded_chat_people",
                "SELECT id, avatar_id FROM accounts \
                 WHERE id IN (SELECT value FROM json_each(?1))",
                vec![ids(people
                    .iter()
                    .map(|person| person.id.to_string())
                    .collect())],
            )
            .await?;
        let room_rows: Vec<IdText> = self
            .all(
                "seeded_chat_rooms",
                "SELECT id FROM chat_rooms WHERE id IN (SELECT value FROM json_each(?1))",
                vec![ids(rooms.iter().map(|room| room.id.to_string()).collect())],
            )
            .await?;
        Ok(Seeded {
            people: people_rows
                .into_iter()
                .map(|row| Ok((AccountId::from_stored(&row.id)?, avatar(row.avatar_id)?)))
                .collect::<StoreResult<_>>()?,
            rooms: room_rows
                .into_iter()
                .map(|row| RoomId::from_stored(&row.id))
                .collect::<StoreResult<_>>()?,
        })
    }

    async fn played_until(&self, room: RoomId) -> StoreResult<Option<Timestamp>> {
        Ok(self
            .first::<PlayedRow>(
                "chat_simulation_played",
                "SELECT until_at FROM chat_simulation WHERE room_id = ?1",
                vec![text(&room.to_string())],
            )
            .await?
            .map(|row| Timestamp::from_unix_ms(row.until_at)))
    }

    async fn play(
        &self,
        room: RoomId,
        from: Option<Timestamp>,
        to: Timestamp,
        events: &[Event],
    ) -> StoreResult<bool> {
        let room_value = text(&room.to_string());
        // Every event checks the claim, so only the request that moved the room on writes.
        let claim = text(&uuid::Uuid::new_v4().to_string());
        let mut statements: Vec<(&'static str, Vec<JsValue>)> = vec![match from {
            None => (
                "INSERT INTO chat_simulation (room_id, claim, until_at) VALUES (?1, ?2, ?3) \
                 ON CONFLICT (room_id) DO NOTHING",
                vec![room_value.clone(), claim.clone(), time(to)],
            ),
            Some(from) => (
                "UPDATE chat_simulation SET claim = ?2, until_at = ?3 \
                 WHERE room_id = ?1 AND until_at = ?4",
                vec![room_value.clone(), claim.clone(), time(to), time(from)],
            ),
        }];
        for event in events {
            match event {
                Event::Post {
                    author,
                    at,
                    body,
                    reply_to,
                } => {
                    let [reply_id, reply_author, reply_at] = reply_to
                        .map_or([JsValue::NULL, JsValue::NULL, JsValue::NULL], target_values);
                    statements.push((
                        concat!(
                            "INSERT INTO chat_messages \
                               (room_id, author_id, body, reply_to, created_at, revision) \
                             SELECT ?1, ?6, ?7, (SELECT id FROM chat_messages WHERE ",
                            target!(),
                            "), ?8, ",
                            next_revision!(),
                            " WHERE ",
                            claimed!(),
                            " AND ",
                            may_speak!("?6", "?1", "?9")
                        ),
                        vec![
                            room_value.clone(),
                            claim.clone(),
                            reply_id,
                            reply_author,
                            reply_at,
                            text(&author.to_string()),
                            text(body),
                            time(*at),
                            time(to),
                        ],
                    ));
                    if let Some(mentions) = Mentions::of(body) {
                        statements.push((
                            NOTIFY_MENTIONS,
                            mention_values(&room_value, &claim, *author, *at, body, &mentions),
                        ));
                    }
                }
                Event::Edit {
                    author,
                    said_at,
                    at,
                    body,
                } => {
                    let [id, author, said] = target_values(Target::Said {
                        author: *author,
                        at: *said_at,
                    });
                    statements.push((
                        concat!(
                            "UPDATE chat_messages SET body = ?6, edited_at = ?7, revision = ",
                            next_revision!(),
                            " WHERE ",
                            target!(),
                            " AND ",
                            claimed!()
                        ),
                        vec![
                            room_value.clone(),
                            claim.clone(),
                            id,
                            author,
                            said,
                            text(body),
                            time(*at),
                        ],
                    ));
                }
                Event::React {
                    target,
                    by,
                    reaction,
                    at,
                } => {
                    let [id, author, said] = target_values(*target);
                    statements.push((
                        concat!(
                            "INSERT INTO chat_reactions \
                               (message_id, account_id, reaction, created_at) \
                             SELECT id, ?6, ?7, ?8 FROM chat_messages WHERE ",
                            target!(),
                            " AND ",
                            claimed!(),
                            " AND EXISTS (SELECT 1 FROM accounts WHERE id = ?6) \
                             ON CONFLICT (message_id, account_id, reaction) DO NOTHING"
                        ),
                        vec![
                            room_value.clone(),
                            claim.clone(),
                            id.clone(),
                            author.clone(),
                            said.clone(),
                            text(&by.to_string()),
                            text(reaction.as_str()),
                            time(*at),
                        ],
                    ));
                    statements.push((
                        concat!(
                            "UPDATE chat_messages SET revision = ",
                            next_revision!(),
                            " WHERE ",
                            target!(),
                            " AND ",
                            claimed!()
                        ),
                        vec![room_value.clone(), claim.clone(), id, author, said],
                    ));
                }
            }
        }
        let results = self.batch("play_chat_simulation", statements).await?;
        Ok(results
            .first()
            .ok_or(StoreError)?
            .meta()
            .map_err(failed("play_chat_simulation"))?
            .and_then(|meta| meta.changes)
            == Some(1))
    }
}
