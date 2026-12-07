import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import { openapiTypes } from "./openapi-types.mjs";

/** Every component schema gets a validator, so the contract is the only list of shapes. */
export function schemaNames(document) {
  return Object.keys(document.components.schemas);
}

/**
 * A named type for every component schema, and the runtime values types cannot carry: every
 * value of each enum schema, and the `passwords_enabled` flag, `limits`, `alert_metrics` and
 * shared `errors` the API exports under its `x-dexera` extension.
 */
export function contractSource(document) {
  const names = schemaNames(document);
  const enums = Object.fromEntries(
    Object.entries(document.components.schemas)
      .filter(([, schema]) => Array.isArray(schema.enum))
      .map(([name, schema]) => [name, schema.enum]),
  );
  const { limits, alert_metrics, rate_limits, errors, passwords_enabled } = document["x-dexera"];
  const json = (value) => JSON.stringify(value, null, 2);
  const keys = (object) =>
    Object.keys(object)
      .map((name) => JSON.stringify(name))
      .join(" | ");
  return [
    'import type { components } from "./openapi";',
    "",
    'type Schemas = components["schemas"];',
    "",
    ...names.map((name) => `export type ${name} = Schemas["${name}"];`),
    "",
    "/** Every value of each enum schema, in the order the API declares them. */",
    `export const API_ENUMS = ${json(enums)} as const satisfies {`,
    `  [Name in ${keys(enums)}]: readonly Schemas[Name][];`,
    "};",
    "",
    "/** Whether the API accepts passwords. While false, sign up and sign in use email codes only. */",
    `export const PASSWORDS_ENABLED: boolean = ${json(passwords_enabled)};`,
    "",
    "/** Limits the API enforces, for clients to respect before sending. */",
    `export const API_LIMITS = ${json(limits)} as const;`,
    "",
    "/** Where each alert metric can be watched, and the levels it takes: at least `min` (above it",
    " *  when `exclusive_min`) and at most `max`. */",
    `export const API_ALERT_METRICS = ${json(alert_metrics)} as const satisfies Record<`,
    '  Schemas["AlertMetric"],',
    '  { markets: readonly Schemas["InstrumentKind"][]; min: number; exclusive_min: boolean; max: number }',
    ">;",
    "",
    "/** Every rate limit by name: what its refusal says and the allowances that all need room. */",
    `export const API_RATE_LIMITS = ${json(rate_limits)} as const satisfies Record<`,
    "  string,",
    "  { message: string; quotas: readonly { max: number; seconds: number }[] }",
    ">;",
    "",
    "/** Error responses the web application answers with itself, as the API would. */",
    `export const API_ERRORS = ${json(errors)} as const satisfies Record<`,
    "  string,",
    "  { status: number; error: ErrorBody }",
    ">;",
  ].join("\n");
}

export function validatorSource(document) {
  const definitions = JSON.parse(
    JSON.stringify(document.components.schemas).replaceAll("#/components/schemas/", "#/$defs/"),
  );
  // Ajv refuses a discriminator's `mapping` and reads the tag values from each branch instead,
  // where the contract also states them; its strict types want the object type it implies.
  for (const schema of Object.values(definitions)) {
    if (!schema.discriminator) continue;
    delete schema.discriminator.mapping;
    schema.type ??= "object";
  }
  const ajv = new Ajv({
    strict: true,
    // Unions tagged by a property (`Notification` by `kind`) pick their branch by it.
    discriminator: true,
    // utoipa annotates number widths; ranges are already expressed with minimum/maximum.
    formats: { int32: true, int64: true, double: true },
    code: { source: true, esm: true, lines: true },
    schemas: { definitions: { $id: "definitions", $defs: definitions } },
  });
  const exports = Object.fromEntries(
    schemaNames(document).map((name) => [`validate${name}`, `definitions#/$defs/${name}`]),
  );
  // Workers forbid runtime code generation, so validators are compiled here, not at import.
  return esmRuntimeImports(standaloneCode(ajv, exports));
}

/**
 * Ajv's ESM output still loads runtime helpers (such as ucs2length for maxLength) with
 * require(). Hoist them to imports; CommonJS interop puts the helper at `default` in bundlers
 * and at `default.default` in Node.
 */
function esmRuntimeImports(code) {
  const imports = [];
  const body = code.replace(/require\("([^"]+)"\)\.default/g, (_, module) => {
    const name = `runtime${imports.length}`;
    imports.push(
      `import * as ${name}Module from "${module}.js";\nconst ${name} = ${name}Module.default?.default ?? ${name}Module.default;`,
    );
    return name;
  });
  return imports.length
    ? body.replace('"use strict";', `"use strict";\n${imports.join("\n")}`)
    : body;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(import.meta.dirname, "..");
  const {
    openapi: document,
    settings,
    reads,
  } = JSON.parse(
    execFileSync(
      "cargo",
      ["run", "--quiet", "--locked", "-p", "dexera-api", "--bin", "export-contracts"],
      { cwd: root, encoding: "utf8" },
    ),
  );
  const types = openapiTypes(document);
  const declarations = schemaNames(document)
    .map(
      (name) =>
        `export declare const validate${name}: ValidateFunction<components["schemas"]["${name}"]>;`,
    )
    .join("\n");
  const header = "// Generated by pnpm contracts:generate. Do not edit.\n";
  const artifacts = {
    "contracts/openapi.json": `${JSON.stringify(document, null, 2)}\n`,
    "contracts/settings.json": `${JSON.stringify(settings, null, 2)}\n`,
    "contracts/reads.json": `${JSON.stringify(reads, null, 2)}\n`,
    "packages/api-client/src/generated/openapi.ts": `${header}${types}`,
    "packages/api-client/src/generated/contract.ts": `${header}${contractSource(document)}\n`,
    "packages/api-client/src/generated/validators.js": `${header}${validatorSource(document)}\n`,
    "packages/api-client/src/generated/validators.d.ts": `${header}import type { ValidateFunction } from "ajv";\nimport type { components } from "./openapi";\n\n${declarations}\n`,
  };
  let changed = false;
  for (const [file, content] of Object.entries(artifacts)) {
    const path = resolve(root, file);
    if (process.argv.includes("--write")) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    } else {
      let existing;
      try {
        existing = readFileSync(path, "utf8");
      } catch {
        existing = "";
      }
      if (existing !== content) {
        console.error(
          `${file} is stale. Run pnpm contracts:generate and include the generated changes.`,
        );
        changed = true;
      }
    }
  }
  if (changed) process.exitCode = 1;
  else
    console.log(
      process.argv.includes("--write")
        ? "API contracts generated."
        : "API contracts match Rust source.",
    );
}
