import { describe, expect, it } from "vitest";
import { measure, seconds, shortName, size, speed, TOO_OLD, whyNot, type Live } from "../page/lib/measure";
import type { Test } from "../page/lib/store";

const test: Test = { id: "t", title: "", system: " ", message: "Hello", temperature: 0, maxTokens: 64, models: ["acme/a-GGUF"], createdAt: 1 };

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

it("tells a RightPlace without the capability from a failure", () => {
  expect(whyNot(new Error("Command cmd_resource_sdk_models_list not found"))).toBe(TOO_OLD);
  expect(whyNot("The models could not be read")).toBe("The models could not be read");
});

it("writes numbers short", () => {
  expect([seconds(null), seconds(412), seconds(12_600)]).toEqual([null, "0.4 s", "13 s"]);
  expect([size(543_686_656), size(2.9 * 1024 ** 3)]).toEqual(["519 MB", "2.9 GB"]);
  expect(shortName("ibm-granite/granite-4.0-h-micro-GGUF")).toBe("granite-4.0-h-micro");
});
