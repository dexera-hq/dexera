// Options that indicators and drawing tools declare, such as a moving average's length. They are
// declared as data, so the chart builds their settings form, validates stored values and labels
// instances without code of its own for each plugin.
import { isRecord } from "@/lib/records";
import { isFiniteNumber, type Scale, snap } from "@/lib/scale";

/** A number on a scale; a whole number when its step is 1. */
export type NumberOption = Scale & {
  kind: "number";
  label: string;
  default: number;
};

export type ChoiceOption<Value extends string = string> = {
  kind: "choice";
  label: string;
  default: Value;
  choices: readonly { value: Value; label: string }[];
};

export type ToggleOption = { kind: "toggle"; label: string; default: boolean };

export type OptionSpec = NumberOption | ChoiceOption | ToggleOption;

/** A plugin's options by key, in the order its form shows them. */
export type OptionsSchema = Readonly<Record<string, OptionSpec>>;

export type OptionValue = number | string | boolean;

/** Options as stored and passed around, before a plugin reads them through its schema. */
export type Options = Record<string, OptionValue>;

/** The value a spec describes: a choice's own values, such as a price source's names. */
export type ValueOf<Spec extends OptionSpec> = Spec extends NumberOption
  ? number
  : Spec extends ChoiceOption<infer Value>
    ? Value
    : Spec extends ToggleOption
      ? boolean
      : never;

/** The values a schema describes, typed per key for the plugin that declares it. */
export type OptionValues<Schema extends OptionsSchema> = {
  readonly [Key in keyof Schema]: ValueOf<Schema[Key]>;
};

export function defaultOptions(schema: OptionsSchema): Options {
  const options: Options = {};
  for (const [key, spec] of Object.entries(schema)) options[key] = spec.default;
  return options;
}

/** One value checked against its spec, or the spec's default when it does not fit. */
export function parseOption<Spec extends OptionSpec>(spec: Spec, value: unknown): ValueOf<Spec>;
export function parseOption(spec: OptionSpec, value: unknown): OptionValue {
  switch (spec.kind) {
    case "number":
      return isFiniteNumber(value) ? snap(value, spec) : spec.default;
    case "choice":
      return spec.choices.find((choice) => choice.value === value)?.value ?? spec.default;
    case "toggle":
      return typeof value === "boolean" ? value : spec.default;
  }
}

/**
 * Options read back from storage, or from anyone but the chart: every key of the schema, each
 * value valid for its spec, and nothing else.
 */
export function parseOptions(schema: OptionsSchema, input: unknown): Options {
  const record = isRecord(input) ? input : {};
  const options: Options = {};
  for (const [key, spec] of Object.entries(schema)) options[key] = parseOption(spec, record[key]);
  return options;
}

/** Whether two option sets hold the same values (a change that needs a recompute). */
export function sameOptions(a: Options, b: Options): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
