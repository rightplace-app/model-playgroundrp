import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, useConfirm, useToast } from "@rightplace/ui";
import { useAppletUiState, useSidebarHost, type AppletCtx, type ModelInfo, type SidebarAction } from "@rightplace/applet-sdk/v2";
import { FlaskConical, Plus } from "lucide-react";
import { CopyContextIcon } from "./CopyContextIcon.js";
import { copyContext } from "./lib/context.js";
import { messageOf, TOO_OLD, whyNot } from "./lib/measure.js";
import { buildSidebar, titleOf } from "./lib/sidebar.js";
import { NO_PICTURE, openStore, type Run, type Test } from "./lib/store.js";
import { useRunner } from "./lib/useRunner.js";
import { TestView } from "./TestView.js";

const SAVE_AFTER_MS = 400;

export default function App({ ctx }: { ctx: AppletCtx }) {
  const store = useMemo(() => openStore(ctx), [ctx]);
  const models = ctx.sdk.models;
  const toast = useToast();
  const confirm = useConfirm();
  const [tests, setTests] = useState<Test[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [wantedId, setOpenId] = useAppletUiState<string | null>(ctx, `model-playground:${ctx.resourceId}:open`, null);
  const [installed, setInstalled] = useState<ModelInfo[] | null>(null);
  /** Why no model can be asked here; null when they can, or while that is read. */
  const [blocked, setBlocked] = useState<string | null>(models ? null : TOO_OLD);
  const [runs, setRuns] = useState<{ testId: string; list: Run[] } | null>(null);
  const [hostWaited, setHostWaited] = useState(false);
  /** Typing saves by itself, a moment after the last key. */
  const saving = useRef<{ test: Test; timer: ReturnType<typeof setTimeout> } | null>(null);
  const open = tests?.find((test) => test.id === wantedId) ?? tests?.[0] ?? null;
  const openId = open?.id ?? null;

  const notSaved = useCallback((error: unknown) => toast({ title: "The test was not saved", message: messageOf(error), severity: "error" }), [toast]);

  const readModels = useCallback(() => {
    models?.list().then((found) => {
      setInstalled(found.models);
      setBlocked(null);
    }, (error) => setBlocked(whyNot(error)));
  }, [models]);

  useEffect(() => {
    let current = true;
    const read = () => store.tests().then((found) => { if (current && !saving.current) setTests(found); }, (error) => { if (current) setFailed(messageOf(error)); });
    void read();
    readModels();
    // Another device changed a test.
    const listening = ctx.sdk.resourceSync?.onChanged?.(() => void read());
    // An agent did, through a method.
    const agents = ctx.sdk.dataChanges?.subscribe(() => void read());
    const wait = setTimeout(() => setHostWaited(true), 1000);
    return () => { current = false; clearTimeout(wait); for (const ear of [listening, agents]) void ear?.then((off) => off(), () => {}); };
  }, [ctx, readModels, store]);

  useEffect(() => {
    if (!openId) return;
    let current = true;
    const read = () => store.runs(openId).then((list) => { if (current) setRuns({ testId: openId, list }); }, (error) => console.warn("[model-playground] earlier answers were not read:", error));
    void read();
    // An agent ran this test.
    const agents = ctx.sdk.dataChanges?.subscribe(() => void read());
    return () => { current = false; void agents?.then((off) => off(), () => {}); };
  }, [ctx, openId, store]);

  const runner = useRunner(models, store, useCallback((run: Run) => {
    setRuns((shown) => (shown?.testId === run.testId ? { ...shown, list: [run, ...shown.list] } : shown));
    readModels();
  }, [readModels]));

  const saveNow = useCallback(() => {
    const waiting = saving.current;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    saving.current = null;
    store.save(waiting.test).catch(notSaved);
  }, [notSaved, store]);
  useEffect(() => saveNow, [saveNow]);

  const change = useCallback((test: Test) => {
    setTests((all) => all?.map((other) => (other.id === test.id ? test : other)) ?? null);
    if (saving.current?.test.id === test.id) clearTimeout(saving.current.timer);
    else saveNow();
    saving.current = { test, timer: setTimeout(saveNow, SAVE_AFTER_MS) };
  }, [saveNow]);

  const add = useCallback((from?: Test) => {
    const firstTwo = (kind: ModelInfo["kind"]) => (installed ?? []).filter((model) => model.kind === kind).slice(0, 2).map((model) => model.id);
    const test: Test = {
      id: crypto.randomUUID(),
      title: from ? `${titleOf(from)} copy` : "",
      system: from?.system ?? "",
      message: from?.message ?? "",
      temperature: from?.temperature ?? 0.7,
      maxTokens: from?.maxTokens ?? 1024,
      kind: from?.kind ?? "text",
      models: from?.models ?? firstTwo("text"),
      picture: from?.picture ?? { ...NO_PICTURE, models: firstTwo("image") },
      createdAt: Date.now(),
    };
    setTests((all) => [...(all ?? []), test]);
    setOpenId(test.id);
    store.save(test).catch(notSaved);
  }, [installed, notSaved, setOpenId, store]);

  const { stop, testId: runningId } = runner;
  const remove = useCallback(async (test: Test) => {
    const yes = await confirm({
      title: `Delete “${titleOf(test)}”?`,
      description: "Its answers on this computer are deleted too.",
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!yes) return;
    if (saving.current?.test.id === test.id) {
      clearTimeout(saving.current.timer);
      saving.current = null;
    }
    if (runningId === test.id) stop();
    try {
      await store.remove(test.id);
      setTests((all) => all?.filter((other) => other.id !== test.id) ?? null);
    } catch (error) {
      toast({ title: "The test was not deleted", message: messageOf(error), severity: "error" });
    }
  }, [confirm, runningId, stop, store, toast]);

  const handOver = useCallback(async (test: Test) => {
    try {
      const without = await copyContext(ctx, test);
      toast(without === null ? { title: "Context copied", severity: "success" } : { title: "Copied without an rpid", message: without, severity: "warning" });
    } catch (error) {
      toast({ title: "The context was not copied", message: messageOf(error), severity: "error" });
    }
  }, [ctx, toast]);

  const sidebar = useMemo(
    () => buildSidebar({ title: "Model Playground", tests: tests ?? [], openId, loading: tests === null && failed === null }),
    [failed, openId, tests],
  );
  const { hostSidebar } = useSidebarHost({
    ctx,
    model: sidebar,
    onAction: (action: SidebarAction, host) => {
      if (action.type === "select") setOpenId(action.id);
      else if (action.type === "sectionAction" && action.id === "newTest") add();
      else if (action.type === "contextMenu" && action.id) {
        const test = tests?.find((other) => other.id === action.id);
        if (test) {
          host.presentMenu(action.token, [
            { label: "Copy context", icon: CopyContextIcon, onAction: () => void handOver(test) },
            { label: "Duplicate", onAction: () => add(test) },
            { label: "Delete…", onAction: () => void remove(test) },
          ]);
        }
      }
    },
  });

  return (
    <div className="mpg-page">
      {!hostSidebar && (hostWaited || !ctx.sdk.workspaces?.setSidebar) && (
        <nav className="mpg-menu" aria-label="Tests">
          <div className="mpg-menu__head">
            <span>Tests</span>
            <Button variant="ghost" size="icon" title="New test" aria-label="New test" onClick={() => add()}><Plus /></Button>
          </div>
          {tests?.map((test) => (
            <button key={test.id} type="button" className={`mpg-menu__row${test.id === openId ? " mpg-menu__row--active" : ""}`} aria-current={test.id === openId}
              data-rp-id={test.id} data-rp-type="model-playground.test" data-rp-label={titleOf(test)} data-rp-source={ctx.resourceId} onClick={() => setOpenId(test.id)}>
              {titleOf(test)}
            </button>
          ))}
        </nav>
      )}
      <main className="mpg-main">
        {failed ? (
          <Empty title="The tests could not be read" text={failed} />
        ) : open ? (
          <TestView key={open.id} ctx={ctx} store={store} test={open} runs={runs?.testId === open.id ? runs.list : []} installed={installed} blocked={blocked}
            onRetry={blocked === TOO_OLD ? undefined : readModels} runner={runner} onChange={change} onDelete={() => void remove(open)} onCopyContext={() => void handOver(open)} onRun={(wanted) => { saveNow(); runner.start(open, wanted); }} />
        ) : tests ? (
          <Empty title="Compare AI models" text="Ask several models the same thing. See their answers or pictures side by side, with the time and memory each took.">
            <Button onClick={() => add()}><Plus /> New test</Button>
          </Empty>
        ) : null}
      </main>
    </div>
  );
}

function Empty({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="mpg-empty">
      <FlaskConical size={28} aria-hidden />
      <h2 className="mpg-empty__title">{title}</h2>
      <p className="mpg-empty__text">{text}</p>
      {children}
    </div>
  );
}
