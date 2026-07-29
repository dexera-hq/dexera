import assert from "node:assert/strict";
import test from "node:test";
import { schemaToTypeScript } from "./lib/json-schema-to-typescript.mjs";

test("derives required, optional, nested, and exclusive fields from a schema", () => {
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["id", "nested"],
    properties: {
      id: { type: "string" },
      nested: {
        type: "object",
        additionalProperties: false,
        required: ["state"],
        properties: { state: { const: "ok" } },
      },
      payload: { type: "object" },
      payload_ref: { type: "string" },
    },
    not: { required: ["payload", "payload_ref"] },
  };

  const output = schemaToTypeScript("Contract", schema);

  assert.match(output, /id: string;/);
  assert.match(output, /nested: \{\n\s+state: "ok";/);
  assert.match(output, /payload\?: Record<string, unknown>;/);
  assert.match(output, /\{ payload\?: never \} \| \{ payload_ref\?: never \}/);
});

test("reflects added schema fields without generator template changes", () => {
  const original = {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string" } },
  };
  const changed = {
    ...original,
    required: ["id", "revision"],
    properties: { ...original.properties, revision: { type: "integer" } },
  };

  assert.doesNotMatch(schemaToTypeScript("Contract", original), /revision/);
  assert.match(schemaToTypeScript("Contract", changed), /revision: number;/);
});
