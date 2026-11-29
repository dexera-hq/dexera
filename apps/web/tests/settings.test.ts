import assert from "node:assert/strict";
import { test } from "node:test";
import { centerSquare, fileProblem, MAX_SOURCE_BYTES } from "../src/features/settings/picture";

test("pictures are cropped to their centered square", () => {
  assert.deepEqual(centerSquare(900, 600), { x: 150, y: 0, size: 600 });
  assert.deepEqual(centerSquare(600, 901), { x: 0, y: 150, size: 600 });
  assert.deepEqual(centerSquare(1, 1), { x: 0, y: 0, size: 1 });
});

test("files that cannot be pictures are refused before they are read", () => {
  assert.equal(fileProblem({ type: "image/png", size: MAX_SOURCE_BYTES }), undefined);
  assert.match(fileProblem({ type: "image/png", size: MAX_SOURCE_BYTES + 1 }) ?? "", /10 MB/);
  for (const type of ["image/svg+xml", "image/gif", "text/html", ""]) {
    assert.match(fileProblem({ type, size: 10 }) ?? "", /PNG, JPEG or WebP/, type);
  }
});
