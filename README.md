# Model Playground

Ask several AI models the same thing and compare their answers, with the time and memory each took.

Design: `rightplace-project/docs/proposals/2026-12-28-model-playground.md`.

- A test is instructions, a message, two settings and the models to ask. It is kept in the Resource's database and syncs.
- An answer and its numbers are kept on the computer that made them, 20 for each model of a test. Another computer's speed says nothing about this one.
- The models are those of Settings, Local models, called through `ctx.sdk.models` (scope `models:run`). They answer one after another, because one text model runs at a time.
- What was not measured is left out. Nothing is ranked.

Not in this version: pictures, cloud models, methods for agents.

## Develop

`page/` is the screen; there is no backend. `pnpm typecheck` checks the types.
