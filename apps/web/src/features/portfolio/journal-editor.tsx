"use client";
import { API_LIMITS, isJournalEntry, isJournalRecord, type JournalEntry } from "@dexera/api-client";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { TagInput } from "@/components/arc/tag-input/tag-input";
import { Textarea } from "@/components/arc/textarea/textarea";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Loading } from "@/components/loading/loading";
import { SubmissionNotice } from "@/components/submission/submission-notice";
import { leaveIfSignedOut } from "@/lib/login";
import { errorCode, failureMessage, isRateLimited, webEmpty, webJson } from "@/lib/web-client";
import { journalPath, journalProblem } from "./journal";
import styles from "./journal.module.css";
import { dateTime, type Trade } from "./model";

type Props = {
  trade: Trade;
  onDirty: (value: boolean) => void;
  onBusy: (value: boolean) => void;
  onSaved: () => void;
};
export function JournalEditor({ trade, onDirty, onBusy, onSaved }: Props) {
  const path = journalPath(trade);
  const [entry, setEntry] = useState<JournalEntry | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [message, setMessage] = useState("");
  const saving = useRef(false);
  const remove = useRef<HTMLButtonElement>(null);
  const notesField = useRef<HTMLTextAreaElement>(null);
  const reads = useRef<AbortController | null>(null);
  const limit = useCooldown();
  const dirty =
    loaded &&
    (notes !== (entry?.notes ?? "") ||
      JSON.stringify(tags) !== JSON.stringify(entry?.tags ?? []) ||
      tagDraft.trim().length > 0);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  useEffect(() => {
    onBusy(pending);
    return () => onBusy(false);
  }, [pending, onBusy]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const load = useCallback(async () => {
    reads.current?.abort();
    const controller = new AbortController();
    reads.current = controller;
    const signal = controller.signal;
    setLoading(true);
    setError(null);
    setMessage("");
    try {
      const data = await webJson(path, isJournalRecord, { signal });
      if (signal?.aborted) return;
      setEntry(data.entry ?? null);
      setNotes(data.entry?.notes ?? "");
      setTags(data.entry?.tags ?? []);
      setTagDraft("");
      setLoaded(true);
      setBlocked(false);
    } catch (failure) {
      if (signal?.aborted || leaveIfSignedOut(failure)) return;
      setError(failureMessage(failure));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void load();
    return () => reads.current?.abort();
  }, [load]);
  const mutate = async (deleting: boolean) => {
    if (saving.current || !loaded || loading || blocked || limit.cooldown) return;
    const problem = deleting ? null : journalProblem(notes, tags);
    setError(problem);
    setMessage("");
    if (problem) return;
    if (!deleting && !dirty && entry) {
      setMessage("Saved");
      return;
    }
    saving.current = true;
    setPending(true);
    try {
      if (deleting) {
        if (!entry) return;
        await webEmpty(path, {
          method: "DELETE",
          json: { version: entry.version },
          patient: false,
        });
        setEntry(null);
        setNotes("");
        setTags([]);
        setTagDraft("");
        setMessage("Entry deleted");
        setConfirmation(false);
      } else {
        const saved = await webJson(path, isJournalEntry, {
          method: "PUT",
          json: { version: entry?.version ?? null, notes, tags },
          patient: false,
        });
        setEntry(saved);
        setNotes(saved.notes);
        setTags(saved.tags);
        setTagDraft("");
        setMessage("Saved");
      }
      onDirty(false);
      onSaved();
    } catch (failure) {
      setConfirmation(false);
      if (leaveIfSignedOut(failure) || limit.holdFor(failure)) return;
      setError(failureMessage(failure));
      // A failed response may have followed a committed write. Never retry that version blindly.
      if (
        !isRateLimited(failure) &&
        errorCode(failure) !== "invalid_journal_entry" &&
        errorCode(failure) !== "journal_full"
      )
        setBlocked(true);
      setConfirmation(false);
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void mutate(false);
  };
  return (
    <section className={styles.editor} aria-label="Trade journal">
      <h3>Journal</h3>
      <Loading
        loading={loading && !loaded}
        label="Loading journal entry"
        sample={<div className={styles.sample} />}
      >
        {() => (
          <form onSubmit={submit} noValidate>
            <fieldset disabled={pending || loading || !loaded} className={styles.fields}>
              <Textarea
                ref={notesField}
                label="Notes"
                rows={5}
                value={notes}
                maxLength={API_LIMITS.journal_notes_chars * 2}
                onChange={(event) => {
                  setNotes(event.target.value);
                  setMessage("");
                }}
                placeholder="Your plan, execution and lessons learned"
                description={`${[...notes].length} / ${API_LIMITS.journal_notes_chars}`}
              />
              <TagInput
                label="Tags"
                draft={tagDraft}
                onDraftChange={setTagDraft}
                value={tags}
                onValueChange={(value) => {
                  setTags(value);
                  setMessage("");
                }}
                description={`Up to ${API_LIMITS.journal_tags} tags. Enter or comma to add.`}
              />
            </fieldset>
            <div className={styles.fields}>
              <SubmissionNotice limit={limit} problem={error}>
                {(blocked || !loaded) && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={loading}
                    onClick={() => void load()}
                  >
                    {loaded ? "Discard draft and reload" : "Retry loading entry"}
                  </Button>
                )}
              </SubmissionNotice>
              <div className={styles.actions}>
                <Button
                  type="submit"
                  loading={pending && !confirmation}
                  disabled={!loaded || loading || blocked || limit.cooldown !== null}
                >
                  Save entry
                </Button>
                {entry && (
                  <Button
                    ref={remove}
                    variant="ghost"
                    disabled={pending || loading || blocked || limit.cooldown !== null}
                    onClick={() => setConfirmation(true)}
                  >
                    Delete entry
                  </Button>
                )}
                <span className={styles.status} role="status">
                  {message || (dirty ? "Unsaved changes" : "")}
                </span>
              </div>
              {entry && (
                <p className={styles.caption}>
                  Trade recorded {dateTime(new Date(entry.recorded_at_ms).toISOString())}. Results
                  reflect the history available then.
                </p>
              )}
            </div>
          </form>
        )}
      </Loading>
      <Dialog
        open={confirmation}
        onOpenChange={(open) => {
          if (!pending) setConfirmation(open);
        }}
      >
        <DialogContent
          title="Delete journal entry"
          description="Delete the notes and tags for this trade?"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (remove.current && !remove.current.disabled
              ? remove.current
              : notesField.current
            )?.focus();
          }}
        >
          <div className={styles.actions}>
            <Button variant="secondary" disabled={pending} onClick={() => setConfirmation(false)}>
              Keep entry
            </Button>
            <Button variant="danger" loading={pending} onClick={() => void mutate(true)}>
              Delete entry
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
