"use client";

import { type ReactNode, useState } from "react";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { within } from "@/lib/scale";
import styles from "./chart.module.css";
import {
  type NumberOption,
  type Options,
  type OptionsSchema,
  type OptionValue,
  parseOption,
} from "./options";

/**
 * The settings of one indicator or drawing, built from its options schema, so a plugin gets its
 * form by declaring options. Changes apply as they are made. The title shows when given;
 * `children` are the panel's actions.
 */
export function OptionsForm({
  title,
  schema,
  values,
  onChange,
  children,
}: {
  title?: string;
  schema: OptionsSchema;
  values: Options;
  onChange: (values: Options) => void;
  children?: ReactNode;
}) {
  const set = (key: string, value: OptionValue) => onChange({ ...values, [key]: value });
  return (
    <>
      {title && <p className={styles.settingsTitle}>{title}</p>}
      <div className={styles.form}>
        {Object.entries(schema).map(([key, spec]) => {
          switch (spec.kind) {
            case "number":
              return (
                <NumberField
                  key={key}
                  spec={spec}
                  value={parseOption(spec, values[key])}
                  onChange={(next) => set(key, next)}
                />
              );
            case "choice":
              return (
                <Select
                  key={key}
                  label={spec.label}
                  options={spec.choices}
                  value={parseOption(spec, values[key])}
                  onValueChange={(next) => set(key, parseOption(spec, next))}
                />
              );
            case "toggle":
              return (
                <div key={key} className={styles.toggle}>
                  <Checkbox
                    label={spec.label}
                    checked={parseOption(spec, values[key])}
                    onCheckedChange={(next) => set(key, next === true)}
                  />
                </div>
              );
          }
        })}
      </div>
      {children && <div className={styles.settingsActions}>{children}</div>}
    </>
  );
}

/** A number typed freely; it applies once it parses within the spec's bounds. */
function NumberField({
  spec,
  value,
  onChange,
}: {
  spec: NumberOption;
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  // A value set from outside (a reset, an undo) replaces what was typed.
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(String(value));
  }
  const parse = (next: string) => (next.trim() === "" ? null : Number(next));
  return (
    <Input
      label={spec.label}
      type="number"
      inputMode={Number.isInteger(spec.step) ? "numeric" : "decimal"}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      value={text}
      error={within(parse(text), spec) ? undefined : `From ${spec.min} to ${spec.max}.`}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const number = parse(next);
        if (within(number, spec)) onChange(parseOption(spec, number));
      }}
      onBlur={() => setText(String(value))}
    />
  );
}
