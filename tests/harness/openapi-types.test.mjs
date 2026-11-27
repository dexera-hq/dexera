import assert from "node:assert/strict";
import test from "node:test";
import { openapiTypes } from "../../scripts/openapi-types.mjs";

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

function generate(schemas, paths = {}) {
  return openapiTypes({ openapi: "3.1.0", paths, components: { schemas } });
}

test("objects keep required, optional and nullable members", () => {
  const output = generate({
    Id: { type: "integer", format: "int64" },
    Item: {
      type: "object",
      required: ["id", "label"],
      properties: {
        id: ref("Id"),
        label: { type: "string", description: "Shown to people." },
        note: { type: ["string", "null"] },
        parent: { oneOf: [ref("Id"), { type: "null" }] },
        tags: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
  });
  assert.match(output, /\/\*\* Format: int64 \*\/\n {8}Id: number;/);
  assert.match(output, /id: components\["schemas"\]\["Id"\];/);
  assert.match(output, /\/\*\* @description Shown to people\. \*\/\n {12}label: string;/);
  assert.match(output, /note\?: string \| null;/);
  assert.match(output, /parent\?: components\["schemas"\]\["Id"\] \| null;/);
  assert.match(output, /tags\?: string\[\];/);
});

test("enums, defaults and empty objects", () => {
  const output = generate({
    Side: { type: "string", enum: ["buy", "sell"], description: "Order side." },
    Page: {
      type: "object",
      properties: { limit: { type: "integer", default: 50 } },
    },
    Empty: { type: "object" },
  });
  assert.match(
    output,
    / {8}\/\*\*\n {9}\* @description Order side\.\n {9}\* @enum \{string\}\n {9}\*\/\n {8}Side: "buy" \| "sell";/,
  );
  // A defaulted property is always present in responses.
  assert.match(output, /\/\*\* @default 50 \*\/\n {12}limit: number;/);
  assert.match(output, /Empty: Record<string, never>;/);
});

test("a discriminator narrows each branch's tag to its mapped value", () => {
  const output = generate({
    Alert: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
    Mention: {
      type: "object",
      required: ["kind"],
      properties: { kind: { type: "string", enum: ["mention", "other"], description: "Tag." } },
    },
    Event: {
      oneOf: [ref("Alert"), ref("Mention")],
      discriminator: {
        propertyName: "kind",
        mapping: { alert: "#/components/schemas/Alert", mention: "#/components/schemas/Mention" },
      },
    },
  });
  assert.match(output, /The discriminator's values for this schema\.\n.*\n.*\n {12}kind: "alert";/);
  assert.match(
    output,
    /Tag\. \(narrowed to the discriminator's values\)\n.*\n.*\n {12}kind: "mention";/,
  );
  assert.match(
    output,
    /Event: components\["schemas"\]\["Alert"\] \| components\["schemas"\]\["Mention"\];/,
  );
});

test("allOf branches intersect and keep parentheses inside a union", () => {
  const output = generate({
    Update: { type: "object", required: ["price"], properties: { price: { type: "number" } } },
    Stream: {
      oneOf: [
        {
          allOf: [
            ref("Update"),
            {
              type: "object",
              required: ["type"],
              properties: { type: { type: "string", enum: ["update"] } },
            },
          ],
        },
        {
          type: "object",
          required: ["type"],
          properties: { type: { type: "string", enum: ["end"] } },
        },
      ],
    },
  });
  assert.match(output, /Stream: \(components\["schemas"\]\["Update"\] & \{\n/);
  assert.match(output, /\}\) \| \{\n/);
});

test("operations carry parameters, bodies and responses", () => {
  const output = generate(
    { Item: { type: "object", properties: { id: { type: "string" } } } },
    {
      "/v1/items/{item}": {
        put: {
          operationId: "put_item",
          summary: "Replaces an item.",
          parameters: [
            { name: "item", in: "path", required: true, schema: { type: "string" } },
            {
              name: "limit",
              in: "query",
              required: false,
              schema: { type: "integer", default: 10 },
            },
          ],
          requestBody: { required: true, content: { "application/json": { schema: ref("Item") } } },
          responses: {
            200: {
              description: "Saved",
              content: { "application/json": { schema: ref("Item") } },
            },
            204: { description: "Nothing changed" },
          },
        },
      },
    },
  );
  assert.match(output, /"\/v1\/items\/\{item\}": \{/);
  assert.match(output, /\/\*\* Replaces an item\. \*\/\n {8}put: operations\["put_item"\];/);
  assert.match(output, /get\?: never;/);
  // Defaults do not make parameters required: the client may leave them out.
  assert.match(output, /query\?: \{\n {16}limit\?: number;/);
  assert.match(output, /path: \{\n {16}item: string;/);
  assert.match(output, /requestBody: \{\n {12}content: \{\n {16}"application\/json": components/);
  assert.match(output, /\/\*\* @description Saved \*\/\n {12}200: \{/);
  assert.match(output, /\[name: string\]: unknown;/);
  assert.match(output, /204: \{\n(.*\n){3} {16}content\?: never;/);
  assert.match(output, /^export type webhooks = Record<string, never>;$/m);
});

test("refuses OpenAPI features it does not translate instead of guessing", () => {
  for (const [keyword, value] of [
    ["const", "x"],
    ["nullable", true],
    ["prefixItems", []],
    ["patternProperties", {}],
    ["readOnly", true],
  ]) {
    assert.throws(
      () => generate({ Thing: { type: "string", [keyword]: value } }),
      new RegExp(`Unsupported schema keyword "${keyword}"`),
    );
  }
  assert.throws(
    () => generate({ Map: { type: "object", additionalProperties: { type: "string" } } }),
    /Unsupported additionalProperties/,
  );
  assert.throws(() => generate({ Remote: { $ref: "other.json#/Thing" } }), /Only local \$refs/);
  assert.throws(
    () => generate({}, { "/x": { get: { responses: {} } } }),
    /get \/x needs an operationId/,
  );
});
