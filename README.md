# Model Playground

Ask several AI models the same thing and compare their answers, with the time and memory each took.

Design: `rightplace-project/docs/proposals/2026-12-28-model-playground.md`.

- A test is a text or a picture: what to ask, a few settings and the models to ask. It is kept in the Resource's database and syncs.
- An answer and its numbers are kept on the computer that made them, 20 for each model of a test, 5 when they are pictures. Another computer's speed says nothing about this one.
- The models are those of Settings, Local models, called through `ctx.sdk.models` (scope `models:run`). They answer one after another, because one text or image model runs at a time.
- What was not measured is left out. Nothing is ranked.
- An agent uses the methods in `applet.json`: `listModels`, `listTests`, `saveTest`, `runTest`, `listAnswers`, `deleteTest`. A picture test runs only in the page.

Not in this version: cloud models.

## Develop

- `page/` is the screen; it reads and writes its two databases itself.
- `backend/` holds the methods, in Rust, over the same tables. `tests/schema.test.ts` checks that both make the same ones.

Checks: `pnpm typecheck`, the tests in `tests/` (vitest), and `cargo test` in `backend/`.
