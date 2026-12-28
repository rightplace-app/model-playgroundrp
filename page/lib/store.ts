// What a Playground keeps. Tests are in the synced database. Runs are in the database of this
// computer only: another computer's speed and memory say nothing about this one.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

/** What a picture is asked with besides its description; null leaves it to the model. */
export interface PictureSettings {
  /** What must not be in it. */
  without: string;
  /** Width and height. */
  side: number | null;
  steps: number | null;
  guidance: number | null;
  /** Null: another picture each time. */
  seed: number | null;
}

export interface Test {
  id: string;
  title: string;
  kind: "text" | "picture";
  /** What a text model is told before the message. */
  system: string;
  /** For a picture: what it shows. */
  message: string;
  temperature: number;
  maxTokens: number;
  /** The text models. */
  models: string[];
  /** Kept beside the text's own settings, so changing the kind loses nothing. */
  picture: PictureSettings & { models: string[] };
  createdAt: number;
}

export const NO_PICTURE: Test["picture"] = { models: [], without: "", side: null, steps: null, guidance: null, seed: null };

export const modelsOf = (test: Test): string[] => (test.kind === "picture" ? test.picture.models : test.models);

export const withModels = (test: Test, models: string[]): Test =>
  test.kind === "picture" ? { ...test, picture: { ...test.picture, models } } : { ...test, models };

export interface Run {
  id: string;
  testId: string;
  model: string;
  /** What was asked, as it was then. */
  system: string;
  message: string;
  temperature: number;
  maxTokens: number;
  /** Only of a picture: what it was asked with. The picture itself is `store.picture(id)`. */
  picture?: PictureSettings;
  text: string;
  /** `refused`: the model did not start or broke off; `error` says why. */
  ended: "complete" | "length" | "stopped" | "refused";
  error: string | null;
  /** Null when the model was on already. */
  startMs: number | null;
  firstMs: number | null;
  /** From the first piece of the answer to its end; for a picture, from the model being on to the picture. */
  answerMs: number | null;
  tokens: number | null;
  memoryBytes: number | null;
  at: number;
}

export const RUNS_KEPT = 20;
/** A picture is some hundred times the size of an answer. */
export const PICTURES_KEPT = 5;
/** Read again without the database: the pictures on the screen. */
const PICTURES_AT_HAND = 12;

const TESTS = "playground";
const RUNS = "device";

type Row = Record<string, unknown>;

/** `backend/src/lib.rs` runs the same ones; `tests/schema.test.ts` compares them. */
export const TEST_MIGRATIONS = [
  {
    id: "001",
    sql: "CREATE TABLE test (id TEXT PRIMARY KEY, title TEXT NOT NULL, system TEXT NOT NULL, message TEXT NOT NULL, temperature REAL NOT NULL, max_tokens INTEGER NOT NULL, models TEXT NOT NULL, created_at INTEGER NOT NULL)",
  },
  { id: "002", sql: "ALTER TABLE test ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'" },
  { id: "003", sql: "ALTER TABLE test ADD COLUMN picture TEXT NOT NULL DEFAULT '{}'" },
];
export const RUN_MIGRATIONS = [
  { id: "001", sql: "CREATE TABLE run (id TEXT PRIMARY KEY, test_id TEXT NOT NULL, model TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)" },
  { id: "002", sql: "CREATE INDEX run_of_test ON run (test_id, model, at)" },
  { id: "003", sql: "CREATE TABLE picture (run_id TEXT PRIMARY KEY, data TEXT NOT NULL)" },
];

export function openStore(ctx: AppletCtx) {
  const db = ctx.sdk.resourceDb;
  if (!db) throw new Error("This RightPlace cannot keep tests. Update it.");
  const ready = Promise.all([
    db.migrate(TESTS, TEST_MIGRATIONS),
    db.migrate(RUNS, RUN_MIGRATIONS),
  ]);
  ready.catch(() => { /* each call below says it */ });
  const atHand = new Map<string, string>();
  const keepAtHand = (runId: string, data: string) => {
    atHand.set(runId, data);
    if (atHand.size > PICTURES_AT_HAND) atHand.delete(atHand.keys().next().value!);
  };
  const dropLostPictures = () => db.execute(RUNS, "DELETE FROM picture WHERE run_id NOT IN (SELECT id FROM run)", []);
  return {
    async tests(): Promise<Test[]> {
      await ready;
      return (await db.query<Row>(TESTS, "SELECT * FROM test ORDER BY created_at, id")).map(testOf);
    },
    async save(test: Test): Promise<void> {
      await ready;
      await db.execute(TESTS,
        "INSERT INTO test (id, title, system, message, temperature, max_tokens, models, created_at, kind, picture) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (id) DO UPDATE SET title = excluded.title, system = excluded.system, message = excluded.message, " +
        "temperature = excluded.temperature, max_tokens = excluded.max_tokens, models = excluded.models, kind = excluded.kind, picture = excluded.picture",
        [test.id, test.title, test.system, test.message, test.temperature, test.maxTokens, JSON.stringify(test.models), test.createdAt, test.kind, JSON.stringify(test.picture)]);
    },
    async remove(id: string): Promise<void> {
      await ready;
      await db.execute(TESTS, "DELETE FROM test WHERE id = ?", [id]);
      await db.execute(RUNS, "DELETE FROM run WHERE test_id = ?", [id]);
      await dropLostPictures();
    },
    /** Newest first. */
    async runs(testId: string): Promise<Run[]> {
      await ready;
      return (await db.query<Row>(RUNS, "SELECT body FROM run WHERE test_id = ? ORDER BY at DESC, id", [testId])).map((row) => JSON.parse(String(row.body)) as Run);
    },
    /** `data` is the picture as base64 PNG. */
    async addRun(run: Run, data?: string): Promise<void> {
      if (data) keepAtHand(run.id, data);
      await ready;
      await db.execute(RUNS, "INSERT INTO run (id, test_id, model, at, body) VALUES (?, ?, ?, ?, ?)", [run.id, run.testId, run.model, run.at, JSON.stringify(run)]);
      await db.execute(RUNS,
        "DELETE FROM run WHERE test_id = ? AND model = ? AND id NOT IN (SELECT id FROM run WHERE test_id = ? AND model = ? ORDER BY at DESC, id LIMIT ?)",
        [run.testId, run.model, run.testId, run.model, run.picture ? PICTURES_KEPT : RUNS_KEPT]);
      if (!run.picture) return;
      await dropLostPictures();
      if (data) await db.execute(RUNS, "INSERT INTO picture (run_id, data) VALUES (?, ?)", [run.id, data]);
    },
    /** Null when that run made none, or it could not be kept. */
    async picture(runId: string): Promise<string | null> {
      const here = atHand.get(runId);
      if (here) return here;
      await ready;
      const [row] = await db.query<Row>(RUNS, "SELECT data FROM picture WHERE run_id = ?", [runId]);
      if (!row) return null;
      keepAtHand(runId, String(row.data));
      return String(row.data);
    },
  };
}

export type Store = ReturnType<typeof openStore>;

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
const numberOr = (value: unknown): number | null => (typeof value === "number" ? value : null);

function json(text: unknown): unknown {
  // A row somebody changed by hand, or a newer version wrote.
  try { return JSON.parse(String(text)); } catch { return null; }
}

export function testOf(row: Row): Test {
  const picture = (json(row.picture) ?? {}) as Partial<Test["picture"]>;
  return {
    id: String(row.id),
    title: String(row.title),
    system: String(row.system),
    message: String(row.message),
    temperature: Number(row.temperature),
    maxTokens: Number(row.max_tokens),
    kind: row.kind === "picture" ? "picture" : "text",
    models: texts(json(row.models)),
    picture: {
      models: texts(picture.models),
      without: typeof picture.without === "string" ? picture.without : "",
      side: numberOr(picture.side),
      steps: numberOr(picture.steps),
      guidance: numberOr(picture.guidance),
      seed: numberOr(picture.seed),
    },
    createdAt: Number(row.created_at),
  };
}
