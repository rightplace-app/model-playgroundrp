import { useId, useState } from "react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Input, Textarea } from "@rightplace/ui";
import type { AppletCtx, ModelInfo } from "@rightplace/applet-sdk/v2";
import { MoreHorizontal, Play, Plus, Square, Trash2 } from "lucide-react";
import { ModelColumn } from "./ModelColumn.js";
import { shortName, size } from "./lib/measure.js";
import type { Run, Test } from "./lib/store.js";
import type { Runner } from "./lib/useRunner.js";

export function TestView({ ctx, test, runs, installed, blocked, onRetry, runner, onChange, onDelete, onRun }: {
  ctx: AppletCtx;
  test: Test;
  /** Of this test, newest first. */
  runs: Run[];
  installed: ModelInfo[] | null;
  /** Why no model can be asked, in one sentence. */
  blocked: string | null;
  /** Looks again; not there when that cannot help. */
  onRetry?: () => void;
  runner: Runner;
  onChange: (test: Test) => void;
  onDelete: () => void;
  onRun: (models: string[]) => void;
}) {
  const ids = useId();
  const running = runner.testId === test.id;
  const busy = runner.testId !== null;
  const ready = blocked === null && installed !== null && !busy && test.message.trim() !== "";
  const isHere = (id: string) => installed?.some((model) => model.id === id) ?? false;
  const runnable = test.models.filter(isHere);
  const rest = (installed ?? []).filter((model) => !test.models.includes(model.id));
  const set = (patch: Partial<Test>) => onChange({ ...test, ...patch });
  const openModels = () => void ctx.sdk.navigation?.setActiveRoute("/settings/models");

  return (
    <div className="mpg-test">
      <header className="mpg-bar" style={{ height: "var(--toolbar-height)" }}>
        <Input className="mpg-bar__title" aria-label="Name of the test" placeholder="Untitled test" value={test.title} onChange={(e) => set({ title: e.target.value })} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" title="More" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end"><DropdownMenuItem onSelect={onDelete}><Trash2 /> Delete test…</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
        {running ? (
          <Button variant="outline" onClick={runner.stop}><Square /> Stop</Button>
        ) : (
          <Button disabled={!ready || runnable.length === 0} title={busy ? "Another test is running" : undefined} onClick={() => onRun(runnable)}><Play /> Run all</Button>
        )}
      </header>
      {blocked && <p className="mpg-notice">{blocked}{onRetry && <Button variant="outline" onClick={onRetry}>Try again</Button>}</p>}
      <section className="mpg-ask">
        <div className="mpg-field">
          <label htmlFor={`${ids}s`}>Instructions</label>
          <Textarea id={`${ids}s`} rows={4} placeholder="How the model should answer (optional)" value={test.system} onChange={(e) => set({ system: e.target.value })} />
        </div>
        <div className="mpg-field">
          <label htmlFor={`${ids}m`}>Message</label>
          <Textarea id={`${ids}m`} rows={4} placeholder="What every model is asked" value={test.message} onChange={(e) => set({ message: e.target.value })} />
        </div>
        <div className="mpg-ask__settings">
          <NumberField label="Temperature" hint="0 always takes the likeliest word, 2 varies most." value={test.temperature} min={0} max={2} step={0.1} onChange={(temperature) => set({ temperature })} />
          <NumberField label="Longest answer" hint="In tokens. A token is a word or a part of one." value={test.maxTokens} min={1} max={8192} step={1} onChange={(maxTokens) => set({ maxTokens })} />
        </div>
      </section>
      <section className="mpg-columns" aria-label="Models">
        {test.models.map((id) => (
          <ModelColumn key={id} ctx={ctx} id={id} test={test} runs={runs.filter((run) => run.model === id)} live={running ? runner.live[id] : undefined}
            here={installed ? isHere(id) : null} canRun={ready} onRun={() => onRun([id])}
            onRemove={() => set({ models: test.models.filter((other) => other !== id) })} />
        ))}
        {!blocked && (
          <div className="mpg-add">
            {installed?.length === 0 ? (
              <>
                <p className="mpg-muted">No text model on this computer yet.</p>
                <Button variant="link" onClick={openModels}>Local models settings</Button>
              </>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" disabled={!installed}><Plus /> Add a model</Button></DropdownMenuTrigger>
                <DropdownMenuContent>
                  {rest.map((model) => (
                    <DropdownMenuItem key={model.id} title={model.id} onSelect={() => set({ models: [...test.models, model.id] })}>
                      {shortName(model.id)}<span className="mpg-add__size">{size(model.sizeBytes)}</span>
                    </DropdownMenuItem>
                  ))}
                  {rest.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem onSelect={openModels}>Get more in Local models…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** Keeps what is typed until it is a number in range; leaving the field puts the last good one back. */
function NumberField({ label, hint, value, min, max, step, onChange }: {
  label: string; hint: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="mpg-number" title={hint}>
      {label}
      <Input type="number" min={min} max={max} step={step} value={typed ?? String(value)} onBlur={() => setTyped(null)}
        onChange={(e) => {
          setTyped(e.target.value);
          const next = Number(e.target.value);
          if (e.target.value.trim() && next >= min && next <= max && (step < 1 || Number.isInteger(next))) onChange(next);
        }} />
    </label>
  );
}
