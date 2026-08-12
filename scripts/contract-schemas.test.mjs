import assert from "node:assert/strict";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { registerContractSchemas } from "./lib/contract-schemas.mjs";

test("compiles every registered contract schema after references are available", () => {
  const ajv = new Ajv2020({ strict: true });
  const schema = {
    $id: "https://dexera.invalid/root.schema.json",
    type: "object",
    properties: {
      value: { $ref: "https://dexera.invalid/missing.schema.json" },
    },
  };

  assert.throws(
    () => registerContractSchemas(ajv, [schema]),
    /can't resolve reference https:\/\/dexera\.invalid\/missing\.schema\.json/,
  );
});
