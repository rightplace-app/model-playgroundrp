// What a Playground keeps. Tests are in the synced database. Runs are in the database of this
// computer only: another computer's speed and memory say nothing about this one.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

export interface Test {
  id: string;
  title: string;
  /** What the model is told before the message. */
  system: string;
  message: string;
  temperature: number;
  maxTokens: number;
  models: string[];
  createdAt: number;
}

export interface Run {
  id: string;
  testId: string;
  model: string;
  /** What was asked, as it was then. */
  system: string;
  message: string;
  temperature: number;
  maxTokens: number;
  text: string;
  /** `refused`: the model did not start or broke off; `error` says why. */
  ended: "complete" | "length" | "stopped" | "refused";
  error: string | null;
  /** Null when the model was on already. */
  startMs: number | null;
  firstMs: number | null;
  /** From the first piece of the answer to its end. */
  answerMs: number | null;
  tokens: number | null;
  memoryBytes: number | null;
  at: number;
}

export const RUNS_KEPT = 20;

const TESTS = "playground";
const RUNS = "device";

type Row = Record<string, unknown>;

export function openStore(ctx: AppletCtx) {
  const db = ctx.sdk.resourceDb;
  if (!db) throw new Error("This RightPlace cannot keep tests. Update it.");
  const ready = Promise.all([
    db.migrate(TESTS, [{
      id: "001",
      sql: "CREATE TABLE test (id TEXT PRIMARY KEY, title TEXT NOT NULL, system TEXT NOT NULL, message TEXT NOT NULL, " +
        "temperature REAL NOT NULL, max_tokens INTEGER NOT NULL, models TEXT NOT NULL, created_at INTEGER NOT NULL)",
    }]),
    db.migrate(RUNS, [
      { id: "001", sql: "CREATE TABLE run (id TEXT PRIMARY KEY, test_id TEXT NOT NULL, model TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)" },
      { id: "002", sql: "CREATE INDEX run_of_test ON run (test_id, model, at)" },
    ]),
  ]);
  ready.catch(() => { /* each call below says it */ });
  return {
    async tests(): Promise<Test[]> {
      await ready;
      return (await db.query<Row>(TESTS, "SELECT * FROM test ORDER BY created_at, id")).map(testOf);
    },
    async save(test: Test): Promise<void> {
      await ready;
      await db.execute(TESTS,
        "INSERT INTO test (id, title, system, message, temperature, max_tokens, models, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (id) DO UPDATE SET title = excluded.title, system = excluded.system, message = excluded.message, " +
        "temperature = excluded.temperature, max_tokens = excluded.max_tokens, models = excluded.models",
        [test.id, test.title, test.system, test.message, test.temperature, test.maxTokens, JSON.stringify(test.models), test.createdAt]);
    },
    async remove(id: string): Promise<void> {
      await ready;
      await db.execute(TESTS, "DELETE FROM test WHERE id = ?", [id]);
      await db.execute(RUNS, "DELETE FROM run WHERE test_id = ?", [id]);
    },
    /** Newest first. */
    async runs(testId: string): Promise<Run[]> {
      await ready;
      return (await db.query<Row>(RUNS, "SELECT body FROM run WHERE test_id = ? ORDER BY at DESC, id", [testId])).map((row) => JSON.parse(String(row.body)) as Run);
    },
    async addRun(run: Run): Promise<void> {
      await ready;
      await db.execute(RUNS, "INSERT INTO run (id, test_id, model, at, body) VALUES (?, ?, ?, ?, ?)", [run.id, run.testId, run.model, run.at, JSON.stringify(run)]);
      await db.execute(RUNS,
        "DELETE FROM run WHERE test_id = ? AND model = ? AND id NOT IN (SELECT id FROM run WHERE test_id = ? AND model = ? ORDER BY at DESC, id LIMIT ?)",
        [run.testId, run.model, run.testId, run.model, RUNS_KEPT]);
    },
  };
}

export type Store = ReturnType<typeof openStore>;

function testOf(row: Row): Test {
  let models: unknown = [];
  try { models = JSON.parse(String(row.models)); } catch { /* a row somebody changed by hand */ }
  return {
    id: String(row.id),
    title: String(row.title),
    system: String(row.system),
    message: String(row.message),
    temperature: Number(row.temperature),
    maxTokens: Number(row.max_tokens),
    models: Array.isArray(models) ? models.filter((id): id is string => typeof id === "string") : [],
    createdAt: Number(row.created_at),
  };
}
