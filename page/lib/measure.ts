// One model's answer or picture for a test, with the time each part of it took on this computer.
import type { ModelsSdk } from "@rightplace/applet-sdk/v2";
import type { Run, Test } from "./store.js";

/** What a column shows while its model works. */
export interface Live {
  stage: "waiting" | "starting" | "answering" | "making";
  text: string;
  /** Of a picture, 0 to 1; null while the engine does not say. */
  share?: number | null;
}

/** `image` is the picture as base64 PNG. */
export type Measured = Omit<Run, "id" | "at"> & { image?: string };

export const TOO_OLD = "Update RightPlace to run models here.";

/** Why no model can be asked. The page of a RightPlace can be newer than the program under it. */
export function whyNot(error: unknown): string {
  const message = messageOf(error);
  return /\bcommand\b.*\bnot found\b/i.test(message) ? TOO_OLD : message;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type Measure = (
  models: ModelsSdk,
  test: Test,
  model: string,
  onLive: (live: Live) => void,
  onStart: (stop: () => void) => void,
  now?: () => number,
) => Promise<Measured>;

/**
 * Asks `model` and answers the finished run; it never rejects, a refusal is a run too.
 * `onStart` gets the way to stop it.
 */
export const measure: Measure = (models, test, ...rest) => (test.kind === "picture" ? drawn : answered)(models, test, ...rest);

const isOn = (models: ModelsSdk, model: string) =>
  models.list().then((found) => found.models.some((m) => m.id === model && m.on), () => false);

const memoryOf = (models: ModelsSdk, model: string) =>
  models.list().then((found) => found.models.find((m) => m.id === model)?.memoryBytes ?? null, () => null);

const drawn: Measure = async (models, test, model, onLive, onStart, now = () => performance.now()) => {
  const wasOn = await isOn(models, model);
  const asked = now();
  let making: number | null = null;
  const { models: _models, ...picture } = test.picture;
  const run = {
    testId: test.id, model, system: "", message: test.message, temperature: 0, maxTokens: 0, picture, text: "", tokens: null, firstMs: null,
  };
  const startMs = () => (wasOn || making === null ? null : Math.round(making - asked));
  onLive({ stage: wasOn ? "making" : "starting", text: "", share: null });
  try {
    if (!models.image) throw new Error(TOO_OLD);
    const { side, steps, guidance, seed } = picture;
    const asking = models.image(
      {
        model,
        prompt: test.message,
        ...(picture.without.trim() ? { negativePrompt: picture.without } : {}),
        ...(side === null ? {} : { width: side, height: side }),
        ...(steps === null ? {} : { steps }),
        ...(guidance === null ? {} : { guidance }),
        ...(seed === null ? {} : { seed }),
      },
      {
        onProgress({ stage, share }) {
          if (stage !== "making") return;
          making ??= now();
          onLive({ stage, text: "", share });
        },
      },
    );
    onStart(asking.stop);
    const { dataBase64 } = await asking.done;
    const answerMs = Math.round(now() - (wasOn ? asked : making ?? asked));
    if (!dataBase64) return { ...run, ended: "stopped", error: null, startMs: startMs(), answerMs: null, memoryBytes: null };
    return { ...run, ended: "complete", error: null, startMs: startMs(), answerMs, memoryBytes: await memoryOf(models, model), image: dataBase64 };
  } catch (error) {
    return { ...run, ended: "refused", error: whyNot(error), startMs: startMs(), answerMs: null, memoryBytes: null };
  }
};

const answered: Measure = async (models, test, model, onLive, onStart, now = () => performance.now()) => {
  const wasOn = await isOn(models, model);
  const asked = now();
  let answering: number | null = null;
  let first: number | null = null;
  let text = "";
  const run = {
    testId: test.id, model, system: test.system, message: test.message, temperature: test.temperature, maxTokens: test.maxTokens,
  };
  const times = (end: number) => ({
    startMs: wasOn || answering === null ? null : Math.round(answering - asked),
    firstMs: first === null || answering === null ? null : Math.round(first - answering),
    answerMs: first === null ? null : Math.round(end - first),
  });
  onLive({ stage: wasOn ? "answering" : "starting", text });
  try {
    const answer = models.chat(
      {
        model,
        messages: [{ role: "user", content: test.message }],
        ...(test.system.trim() ? { system: test.system } : {}),
        temperature: test.temperature,
        maxTokens: test.maxTokens,
      },
      {
        onStage(stage) {
          if (stage !== "answering") return;
          answering = now();
          onLive({ stage, text });
        },
        onText(piece) {
          first ??= now();
          text += piece;
          onLive({ stage: "answering", text });
        },
      },
    );
    onStart(answer.stop);
    const done = await answer.done;
    const end = now();
    const memoryBytes = await memoryOf(models, model);
    return { ...run, text: done.text, ended: done.ended, error: null, ...times(end), tokens: done.usage?.outputTokens ?? null, memoryBytes };
  } catch (error) {
    return { ...run, text, ended: "refused", error: messageOf(error), ...times(now()), tokens: null, memoryBytes: null };
  }
};

export function seconds(ms: number | null): string | null {
  if (ms === null) return null;
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** Tokens a second, or null when the engine did not count or the answer was too short to tell. */
export function speed(run: Pick<Run, "tokens" | "answerMs">): string | null {
  if (run.tokens === null || run.tokens < 2 || !run.answerMs) return null;
  const rate = (run.tokens * 1000) / run.answerMs;
  return `${rate < 10 ? rate.toFixed(1) : Math.round(rate)} tokens/s`;
}

export function size(bytes: number | null): string | null {
  if (bytes === null) return null;
  const mb = bytes / 1024 ** 2;
  return mb < 1000 ? `${Math.round(mb)} MB` : `${Number((mb / 1024).toFixed(1))} GB`;
}

/** "granite-4.0-h-micro" of "ibm-granite/granite-4.0-h-micro-GGUF". */
export function shortName(id: string): string {
  return (id.split("/").pop() || id).replace(/[-_.]gguf$/i, "");
}
