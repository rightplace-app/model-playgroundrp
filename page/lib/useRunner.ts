// Runs models one after another: only one text or image model of a computer is on at a time.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelsSdk } from "@rightplace/applet-sdk/v2";
import { measure, type Live } from "./measure.js";
import type { Run, Store, Test } from "./store.js";

export interface Runner {
  /** The test whose models run now. */
  testId: string | null;
  /** By model; a model whose answer has ended is not in it. */
  live: Record<string, Live>;
  start(test: Test, models: string[]): void;
  stop(): void;
}

export function useRunner(models: ModelsSdk | undefined, store: Store, onRun: (run: Run) => void): Runner {
  const [testId, setTestId] = useState<string | null>(null);
  const [live, setLive] = useState<Record<string, Live>>({});
  const work = useRef<{ stopped: boolean; stopAnswer: () => void } | null>(null);
  const onRunRef = useRef(onRun);
  onRunRef.current = onRun;

  const stop = useCallback(() => {
    if (!work.current) return;
    work.current.stopped = true;
    work.current.stopAnswer();
  }, []);
  useEffect(() => stop, [stop]);

  const start = useCallback((test: Test, wanted: string[]) => {
    if (!models || work.current || wanted.length === 0) return;
    const mine = { stopped: false, stopAnswer: () => {} };
    work.current = mine;
    setTestId(test.id);
    setLive(Object.fromEntries(wanted.map((model): [string, Live] => [model, { stage: "waiting", text: "" }])));
    void (async () => {
      for (const model of wanted) {
        if (mine.stopped) break;
        const { image, ...measured } = await measure(models, test, model,
          (now) => setLive((all) => ({ ...all, [model]: now })),
          (stopAnswer) => { mine.stopAnswer = stopAnswer; });
        mine.stopAnswer = () => {};
        const run: Run = { ...measured, id: crypto.randomUUID(), at: Date.now() };
        // It is on the screen also when it cannot be kept.
        const kept = store.addRun(run, image);
        onRunRef.current(run);
        setLive(({ [model]: _ended, ...rest }) => rest);
        await kept.catch((error) => console.warn("[model-playground] an answer was not kept:", error));
      }
      work.current = null;
      setTestId(null);
      setLive({});
    })();
  }, [models, store]);

  return { testId, live, start, stop };
}
