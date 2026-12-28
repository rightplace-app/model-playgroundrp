import { describe, expect, it } from "vitest";
import { measure, seconds, shortName, size, speed, TOO_OLD, whyNot, type Live } from "../page/lib/measure";
import { modelsOf, NO_PICTURE, testOf, withModels, type Test } from "../page/lib/store";

const test: Test = { id: "t", title: "", kind: "text", picture: NO_PICTURE, system: " ", message: "Hello", temperature: 0, maxTokens: 64, models: ["acme/a-GGUF"], createdAt: 1 };

/** A model whose answer moves the clock by itself. */
function models(on: boolean, play: (h: { onStage(s: "answering"): void; onText(t: string): void }, tick: (ms: number) => void) => object) {
  let clock = 0;
  const asked: object[] = [];
  return {
    asked,
    now: () => clock,
    sdk: {
      list: async () => ({ freeMemoryBytes: 1, models: [{ id: "acme/a-GGUF", kind: "text", runsOn: "device", sizeBytes: 1, neededBytes: 1, on, memoryBytes: 2 * 1024 ** 3 }] }),
      chat: (request: object, handlers: never) => {
        asked.push(request);
        return { stop() {}, done: (async () => play(handlers, (ms) => { clock += ms; }))() };
      },
    } as never,
  };
}

describe("one model's answer", () => {
  it("times the start, the first word and the rest apart", async () => {
    const m = models(false, (h, tick) => {
      tick(2000); h.onStage("answering"); tick(400); h.onText("Good "); tick(1000); h.onText("day");
      return { text: "Good day", usage: { inputTokens: 3, outputTokens: 40 }, ended: "complete" };
    });
    const live: Live[] = [];
    const run = await measure(m.sdk, test, "acme/a-GGUF", (l) => live.push(l), () => {}, m.now);
    expect(run).toMatchObject({ text: "Good day", ended: "complete", error: null, startMs: 2000, firstMs: 400, answerMs: 1000, tokens: 40, memoryBytes: 2 * 1024 ** 3 });
    expect(speed(run)).toBe("40 tokens/s");
    expect(live.map((l) => [l.stage, l.text])).toEqual([["starting", ""], ["answering", ""], ["answering", "Good "], ["answering", "Good day"]]);
    // Blank instructions are none.
    expect(m.asked).toEqual([{ model: "acme/a-GGUF", messages: [{ role: "user", content: "Hello" }], temperature: 0, maxTokens: 64 }]);
  });

  it("gives no start time for a model that was on", async () => {
    const m = models(true, (h, tick) => { tick(5); h.onStage("answering"); h.onText("x"); return { text: "x", usage: null, ended: "complete" }; });
    const run = await measure(m.sdk, test, "acme/a-GGUF", () => {}, () => {}, m.now);
    expect(run.startMs).toBeNull();
    expect(speed(run)).toBeNull();
  });

  it("keeps a refusal as the outcome, with what came before it", async () => {
    const m = models(false, (h) => { h.onStage("answering"); h.onText("Go"); throw new Error("The computer was nearly out of memory."); });
    expect(await measure(m.sdk, test, "acme/a-GGUF", () => {}, () => {}, m.now)).toMatchObject({ ended: "refused", text: "Go", error: "The computer was nearly out of memory." });
  });
});

describe("one model's picture", () => {
  const drawn: Test = { ...test, kind: "picture", message: "A red apple", picture: { ...NO_PICTURE, models: ["acme/draw"], without: " ", side: 512, seed: 0 } };
  /** An image model that is off, needs 3 s to start and 20 s for a picture. */
  const drawing = (end: () => Promise<object>) => {
    let clock = 0;
    const asked: object[] = [];
    const image = (request: object, { onProgress }: { onProgress(p: object): void }) => {
      asked.push(request);
      return { stop() {}, done: (async () => {
        onProgress({ stage: "starting", share: null });
        clock += 3000; onProgress({ stage: "making", share: null });
        clock += 20_000; onProgress({ stage: "making", share: 1 });
        return end();
      })() };
    };
    return { asked, now: () => clock, sdk: { image, list: async () => ({ models: [{ id: "acme/draw", on: false, memoryBytes: 7 }] }) } as never };
  };

  it("times the start and the making apart, and asks only for what was set", async () => {
    const m = drawing(async () => ({ dataBase64: "iVBO" }));
    const live: Live[] = [];
    const run = await measure(m.sdk, drawn, "acme/draw", (l) => live.push(l), () => {}, m.now);
    expect(run).toMatchObject({ ended: "complete", image: "iVBO", startMs: 3000, answerMs: 20_000, firstMs: null, tokens: null, memoryBytes: 7 });
    expect(run.picture).toEqual({ without: " ", side: 512, steps: null, guidance: null, seed: 0 });
    expect(m.asked).toEqual([{ model: "acme/draw", prompt: "A red apple", width: 512, height: 512, seed: 0 }]);
    expect(live.map((l) => [l.stage, l.share])).toEqual([["starting", null], ["making", null], ["making", 1]]);
  });

  it("keeps a stop and a refusal as the outcome", async () => {
    const stopped = drawing(async () => ({ dataBase64: null }));
    expect(await measure(stopped.sdk, drawn, "acme/draw", () => {}, () => {}, stopped.now)).toMatchObject({ ended: "stopped", error: null, answerMs: null });
    const refused = drawing(async () => { throw new Error("A picture is already being made."); });
    expect(await measure(refused.sdk, drawn, "acme/draw", () => {}, () => {}, refused.now)).toMatchObject({ ended: "refused", error: "A picture is already being made." });
    const old = { list: async () => ({ models: [] }) } as never;
    expect(await measure(old, drawn, "acme/draw", () => {}, () => {}, () => 0)).toMatchObject({ ended: "refused", error: TOO_OLD });
  });
});

describe("a kept test", () => {
  const row = { id: "t", title: "Old", system: "", message: "Hi", temperature: 0.7, max_tokens: 1024, models: '["acme/a"]', created_at: 1 };

  it("from before pictures is a text test", () => {
    expect(testOf({ ...row, kind: "text", picture: "{}" })).toMatchObject({ kind: "text", models: ["acme/a"], picture: NO_PICTURE });
  });

  it("keeps the models of both kinds apart", () => {
    const both = testOf({ ...row, kind: "picture", picture: '{"models":["acme/draw"],"steps":20,"side":"x"}' });
    expect(modelsOf(both)).toEqual(["acme/draw"]);
    expect(both.picture).toMatchObject({ steps: 20, side: null });
    const changed = withModels(both, []);
    expect([changed.models, changed.picture.models]).toEqual([["acme/a"], []]);
  });
});

it("tells a RightPlace without the capability from a failure", () => {
  expect(whyNot(new Error("Command cmd_resource_sdk_models_list not found"))).toBe(TOO_OLD);
  expect(whyNot("The models could not be read")).toBe("The models could not be read");
});

it("writes numbers short", () => {
  expect([seconds(null), seconds(412), seconds(12_600)]).toEqual([null, "0.4 s", "13 s"]);
  expect([size(543_686_656), size(2.9 * 1024 ** 3)]).toEqual(["519 MB", "2.9 GB"]);
  expect(shortName("ibm-granite/granite-4.0-h-micro-GGUF")).toBe("granite-4.0-h-micro");
});
