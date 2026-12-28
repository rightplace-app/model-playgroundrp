import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { RUN_MIGRATIONS, TEST_MIGRATIONS } from "../page/lib/store";

const rust = readFileSync(new URL("../backend/src/lib.rs", import.meta.url), "utf8");

it("the page and the methods make the same tables", () => {
  const inRust = [...rust.matchAll(/^ {4}\("(\d+)", "((?:CREATE|ALTER) .*)"\),$/gm)].map(([, id, sql]) => ({ id, sql }));
  expect(inRust).toEqual([...TEST_MIGRATIONS, ...RUN_MIGRATIONS]);
});
