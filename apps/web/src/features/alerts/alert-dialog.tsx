"use client";

import {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_METRICS,
  type Alert,
  type AlertCondition,
  type AlertFrequency,
  type AlertMetric,
  type AlertRequest,
  API_LIMITS,
  type ErrorCode,
  type Instrument,
  type InstrumentId,
  isOneOf,
  type Ticker,
} from "@dexera/api-client";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { type FormEvent, useEffect, useId, useState } from "react";
import { Alert as Callout } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { DatePicker } from "@/components/arc/date-picker/date-picker";
import { Dialog, DialogContent, DialogTrigger } from "@/components/arc/dialog/dialog";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Select } from "@/components/arc/select/select";
import { TimePicker } from "@/components/arc/time-picker/time-picker";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { MarketSearchContent } from "@/components/market-search/market-search";
import { type Problems, useSubmission } from "@/components/submission/use-submission";
import { leaveIfSignedOut } from "@/lib/login";
import { marketTitle, priceDecimals } from "@/lib/market-format";
import { keysOf } from "@/lib/records";
import { charCount, cleanText, overLimit } from "@/lib/text";
import { sameDay, timeOf } from "@/lib/time";
import { errorCode, failureMessage } from "@/lib/web-client";
import styles from "./alerts.module.css";
import { fetchTicker } from "./api";
import {
  CONDITION_OPTIONS,
  expiryAt,
  expiryBounds,
  FREQUENCY_OPTIONS,
  formatValue,
  isLapsed,
  levelField,
  levelLabel,
  levelProblem,
  levelReading,
  levelText,
  metricOptionsFor,
  metricValue,
  parseLevel,
  useCurrentLabel,
  watches,
} from "./format";

/** What the form opens with: a new alert, an alert to edit, or one to copy. */
export type AlertForm =
  | { kind: "create"; instrument: InstrumentId; price?: number | undefined }
  | { kind: "edit"; alert: Alert; reason?: "expired" }
  | { kind: "copy"; alert: Alert };

type Draft = {
  instrument: InstrumentId;
  metric: AlertMetric;
  condition: AlertCondition;
  level: string;
  frequency: AlertFrequency;
  /** When it expires, or null for never. */
  expiresAt: number | null;
  /** The time of day it expires at, as "HH:mm": kept while no day is picked. */
  expiryTime: string;
  message: string;
};

type Field = "instrument" | "level" | "expiry" | "message";
type Errors = Problems<Field>;

/** The field whose error a change to each part of the draft clears. */
const FIELD_OF_DRAFT = {
  instrument: "instrument",
  metric: null,
  condition: null,
  level: "level",
  frequency: null,
  expiresAt: "expiry",
  expiryTime: "expiry",
  message: "message",
} as const satisfies Record<keyof Draft, Field | null>;

/** Which field a refusal from the API concerns; anything else shows above the buttons. */
const FIELD_OF: Partial<Record<ErrorCode, Field>> = {
  invalid_alert_level: "level",
  unsupported_alert_metric: "instrument",
  invalid_alert_expiry: "expiry",
  invalid_alert_message: "message",
  unknown_instrument: "instrument",
};

/** Spacing of the expiration's time options, in minutes. */
const MINUTE_STEP = 5;

/** The expirations the form offers when opened at `now`. */
const offeredAt = (now: number) => expiryBounds(now, MINUTE_STEP, API_LIMITS.alert_expiry_days);

function draftOf(form: AlertForm, instruments: readonly Instrument[], now: number): Draft {
  if (form.kind === "create") {
    const decimals = priceDecimals(instruments.find((item) => item.id === form.instrument));
    return {
      instrument: form.instrument,
      metric: "price",
      condition: "crossing",
      level: form.price === undefined ? "" : levelText("price", form.price, decimals),
      frequency: "once",
      expiresAt: null,
      // Picking tomorrow then means about a day from now.
      expiryTime: timeOf(offeredAt(now).first),
      message: "",
    };
  }
  const { alert } = form;
  const ahead = isLapsed(alert, now) ? null : (alert.expires_at ?? null);
  return {
    instrument: alert.instrument,
    metric: alert.metric,
    condition: alert.condition,
    level: levelField(alert.level),
    frequency: alert.frequency,
    // One that passed is cleared: the form offers no past time, so a new one is picked or none.
    expiresAt: ahead,
    expiryTime: timeOf(ahead ?? offeredAt(now).first),
    message: alert.message ?? "",
  };
}

const TITLES = {
  create: "New alert",
  edit: "Edit alert",
  copy: "Copy alert",
} as const satisfies Record<AlertForm["kind"], string>;

type FormProps = {
  instruments: readonly Instrument[];
  onClose: () => void;
  onSubmit: (form: AlertForm, request: AlertRequest) => Promise<unknown>;
};

/**
 * Creates, edits or copies an alert. Errors sit beside the field they concern, refusals from the
 * API included. Saving an edit restarts the alert, so a triggered alert's editor says so.
 */
export function AlertDialog({
  form,
  instruments,
  onClose,
  onSubmit,
}: FormProps & {
  /** Open with this form, or closed when null. */
  form: AlertForm | null;
}) {
  return (
    <Dialog open={form !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={form ? TITLES[form.kind] : TITLES.create}
        description={
          form?.kind === "edit" && form.reason === "expired"
            ? "Its expiration passed. Choose a new date, or none, to run it again."
            : undefined
        }
        className={styles.dialog}
      >
        {form && (
          <AlertFormBody
            key={form.kind === "create" ? form.instrument : form.alert.id}
            form={form}
            instruments={instruments}
            onClose={onClose}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AlertFormBody({ form, instruments, onClose, onSubmit }: FormProps & { form: AlertForm }) {
  const [draft, setDraft] = useState(() => draftOf(form, instruments, Date.now()));
  const submission = useSubmission(FIELD_OF);
  const { problems: errors, setProblems: setErrors, pending, limit, held } = submission;
  const [searching, setSearching] = useState(false);
  // When the form opened bounds the expiration: no past time, nothing past the API's limit.
  const [offered] = useState(() => offeredAt(Date.now()));
  const [latest, setLatest] = useState<{
    instrument: InstrumentId;
    ticker: Ticker | null;
  } | null>(null);
  const marketLabel = useId();
  const instrument = instruments.find((item) => item.id === draft.instrument);
  const decimals = priceDecimals(instrument);
  const ticker = latest?.instrument === draft.instrument ? latest.ticker : null;
  // The market's value of what the alert watches: the level's placeholder. A price
  // picked on the chart stands in until the ticker arrives.
  const current = ticker
    ? metricValue(draft.metric, ticker)
    : draft.metric === "price" && form.kind === "create" && form.instrument === draft.instrument
      ? (form.price ?? null)
      : null;
  const change = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next: Errors = { ...current, form: undefined };
      for (const key of keysOf(FIELD_OF_DRAFT)) {
        const field = FIELD_OF_DRAFT[key];
        if (field && key in patch) next[field] = undefined;
      }
      return next;
    });
  };

  // The market's 24 hour statistics, for the level's placeholder and Use current price; fetched
  // again when the market changes.
  useEffect(() => {
    const controller = new AbortController();
    const instrument = draft.instrument;
    fetchTicker(instrument, controller.signal)
      .then((ticker) => setLatest({ instrument, ticker }))
      .catch(() => {
        if (!controller.signal.aborted) setLatest({ instrument, ticker: null });
      });
    return () => controller.abort();
  }, [draft.instrument]);

  const message = cleanText(draft.message);
  const messageLength = charCount(message);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const level = parseLevel(draft.level);
    const invalid: Errors = {};
    const levelError = levelProblem(draft.metric, level);
    if (levelError) invalid.level = levelError;
    // Only a form left open past its expiration gets here: the pickers offer no past time.
    if (isLapsed({ expires_at: draft.expiresAt }, Date.now())) {
      invalid.expiry = "That time has passed.";
    }
    const messageError = overLimit(message, API_LIMITS.alert_message_chars);
    if (messageError) invalid.message = messageError;
    if (level === null) return setErrors(invalid);
    const request: AlertRequest = {
      instrument: draft.instrument,
      metric: draft.metric,
      condition: draft.condition,
      level,
      frequency: draft.frequency,
      ...(draft.expiresAt === null ? {} : { expires_at: draft.expiresAt }),
      ...(message ? { message } : {}),
    };
    void submission.submit(invalid, () => onSubmit(form, request), onClose);
  };

  const currentLevel = current === null ? undefined : levelText(draft.metric, current, decimals);
  const typed = parseLevel(draft.level);
  const reading = errors.level ? null : levelReading(draft.metric, typed, instrument);
  const stopped = form.kind === "edit" && form.alert.status !== "active";

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.field}>
        <span id={marketLabel} className={styles.fieldLabel}>
          Market
        </span>
        <Dialog open={searching} onOpenChange={setSearching}>
          {/* The trigger takes focus back when the search closes. */}
          <DialogTrigger asChild>
            <button
              type="button"
              className={styles.marketField}
              aria-labelledby={marketLabel}
              aria-describedby={errors.instrument ? `${marketLabel}-error` : undefined}
            >
              <MarketLogo market={draft.instrument} size={20} />
              <span className={styles.marketName}>{marketTitle(draft.instrument, instrument)}</span>
              <span className={styles.marketId}>{draft.instrument}</span>
              <Icon icon={ArrowDown01Icon} className={styles.marketChevron} />
            </button>
          </DialogTrigger>
          <MarketSearchContent
            instruments={instruments}
            onSelect={(id) => {
              setSearching(false);
              if (id === draft.instrument) return;
              const picked = instruments.find((item) => item.id === id);
              // A spot market has no funding or open interest: watch its price instead.
              const metric = watches(draft.metric, picked) ? draft.metric : "price";
              // A level other than a change belongs to the market it was set on.
              change({
                instrument: id,
                metric,
                level: metric === "change_24h" ? draft.level : "",
              });
            }}
          />
        </Dialog>
        {errors.instrument && (
          <span id={`${marketLabel}-error`} className={styles.fieldError}>
            {errors.instrument}
          </span>
        )}
      </div>
      <Select
        label="Watch"
        value={draft.metric}
        onValueChange={(metric) => {
          if (!isOneOf(ALERT_METRICS, metric)) return;
          // A price level means nothing as a percentage, so a new value starts empty.
          change({ metric, level: metric === draft.metric ? draft.level : "" });
        }}
        options={metricOptionsFor(instrument)}
      />
      <div className={styles.pair}>
        <Select
          label="Condition"
          value={draft.condition}
          onValueChange={(condition) =>
            isOneOf(ALERT_CONDITIONS, condition) && change({ condition })
          }
          options={CONDITION_OPTIONS}
        />
        <Input
          label={levelLabel(draft.metric)}
          value={draft.level}
          onChange={(event) => change({ level: event.target.value })}
          inputMode="decimal"
          autoComplete="off"
          placeholder={currentLevel}
          error={errors.level}
          {...(reading ? { description: reading } : {})}
          autoFocus={form.kind === "create"}
        />
      </div>
      {/* The market's value now, which the level is compared with, and a way to start from it. */}
      <div className={styles.levelActions}>
        {current !== null && (
          <span className={styles.levelNow}>
            Now {formatValue(draft.metric, current, instrument)}
          </span>
        )}
        {currentLevel !== undefined && (
          <button
            type="button"
            className={styles.inlineAction}
            onClick={() => change({ level: currentLevel })}
          >
            {useCurrentLabel(draft.metric)}
          </button>
        )}
      </div>
      <div className={styles.field}>
        <span className={styles.fieldLabel}>Trigger</span>
        <SegmentedControl
          label="Trigger"
          options={FREQUENCY_OPTIONS}
          value={draft.frequency}
          onValueChange={(frequency) =>
            isOneOf(ALERT_FREQUENCIES, frequency) && change({ frequency })
          }
          className={styles.segments}
        />
      </div>
      <div className={styles.pair}>
        <DatePicker
          label="Expires"
          placeholder="Never"
          value={draft.expiresAt === null ? undefined : new Date(draft.expiresAt)}
          onChange={(day) => {
            if (!day) return change({ expiresAt: null });
            const expiresAt = expiryAt(day, draft.expiryTime, offered);
            change({ expiresAt, expiryTime: timeOf(expiresAt) });
          }}
          minDate={new Date(offered.first)}
          maxDate={new Date(offered.last)}
          {...(errors.expiry ? { description: errors.expiry } : {})}
        />
        {/* The time applies to the picked day, so it waits for one. */}
        <TimePicker
          label="Time"
          value={draft.expiryTime}
          onChange={(expiryTime) =>
            change({
              expiryTime,
              ...(draft.expiresAt === null
                ? {}
                : { expiresAt: expiryAt(new Date(draft.expiresAt), expiryTime, offered) }),
            })
          }
          minuteStep={MINUTE_STEP}
          format="24h"
          disabled={draft.expiresAt === null}
          {...(draft.expiresAt !== null && sameDay(draft.expiresAt, offered.first)
            ? { minTime: timeOf(offered.first) }
            : {})}
          {...(draft.expiresAt !== null && sameDay(draft.expiresAt, offered.last)
            ? { maxTime: timeOf(offered.last) }
            : {})}
        />
      </div>
      <Input
        label="Message"
        value={draft.message}
        onChange={(event) => change({ message: event.target.value })}
        placeholder="Optional, shown when it triggers"
        maxLength={API_LIMITS.alert_message_chars + 20}
        autoComplete="off"
        error={errors.message}
        description={
          messageLength > API_LIMITS.alert_message_chars * 0.8
            ? `${messageLength} of ${API_LIMITS.alert_message_chars} characters`
            : undefined
        }
      />
      <CooldownNotice {...limit} />
      {errors.form && <Callout tone="danger" title={errors.form} />}
      <div className={styles.formActions}>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={pending} disabled={held} focusableWhenDisabled>
          {form.kind === "edit" ? (stopped ? "Save and restart" : "Save alert") : "Create alert"}
        </Button>
      </div>
    </form>
  );
}
