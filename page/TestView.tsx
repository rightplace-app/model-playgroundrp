import { useId, useState } from "react";
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Input,
  SegmentedToggle, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea,
} from "@rightplace/ui";
import type { AppletCtx, ModelInfo } from "@rightplace/applet-sdk/v2";
import { MoreHorizontal, Play, Plus, Square, Trash2 } from "lucide-react";
import { CopyContextIcon } from "./CopyContextIcon.js";
import { ModelColumn } from "./ModelColumn.js";
import { shortName, size, TOO_OLD } from "./lib/measure.js";
import { modelsOf, withModels, type Run, type Store, type Test } from "./lib/store.js";
import type { Runner } from "./lib/useRunner.js";

const SIDES = [512, 768, 1024];

export function TestView({ ctx, store, test, runs, installed: all, blocked: noModels, onRetry, runner, onChange, onDelete, onCopyContext, onRun }: {
  ctx: AppletCtx;
  store: Store;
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
  onCopyContext: () => void;
  onRun: (models: string[]) => void;
}) {
  const ids = useId();
  const running = runner.testId === test.id;
  const busy = runner.testId !== null;
  const drawing = test.kind === "picture";
  const chosen = modelsOf(test);
  const installed = all?.filter((model) => model.kind === (drawing ? "image" : "text")) ?? null;
  // Pictures came to RightPlace after answers.
  const blocked = noModels ?? (drawing && !ctx.sdk.models?.image ? TOO_OLD : null);
  const ready = blocked === null && installed !== null && !busy && test.message.trim() !== "";
  const isHere = (id: string) => installed?.some((model) => model.id === id) ?? false;
  const runnable = chosen.filter(isHere);
  const rest = (installed ?? []).filter((model) => !chosen.includes(model.id));
  const set = (patch: Partial<Test>) => onChange({ ...test, ...patch });
  const setPicture = (patch: Partial<Test["picture"]>) => set({ picture: { ...test.picture, ...patch } });
  const setModels = (models: string[]) => onChange(withModels(test, models));
  const openModels = () => void ctx.sdk.navigation?.setActiveRoute("/settings/models");

  return (
    <div className="mpg-test">
      <header className="mpg-bar" style={{ height: "var(--toolbar-height)" }}>
        <Input className="mpg-bar__title" aria-label="Name of the test" placeholder="Untitled test" value={test.title} onChange={(e) => set({ title: e.target.value })} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" title="More" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onCopyContext}><CopyContextIcon /> Copy context</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onDelete}><Trash2 /> Delete test…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {running ? (
          <Button variant="outline" onClick={runner.stop}><Square /> Stop</Button>
        ) : (
          <Button disabled={!ready || runnable.length === 0} title={busy ? "Another test is running" : undefined} onClick={() => onRun(runnable)}><Play /> Run all</Button>
        )}
      </header>
      {blocked && <p className="mpg-notice">{blocked}{onRetry && blocked === noModels && <Button variant="outline" onClick={onRetry}>Try again</Button>}</p>}
      <section className="mpg-ask">
        {drawing ? (
          <>
            <div className="mpg-field">
              <label htmlFor={`${ids}m`}>Picture</label>
              <Textarea id={`${ids}m`} rows={4} placeholder="What the picture shows" value={test.message} onChange={(e) => set({ message: e.target.value })} />
            </div>
            <div className="mpg-field">
              <label htmlFor={`${ids}w`}>Leave out</label>
              <Textarea id={`${ids}w`} rows={4} placeholder="What must not be in it (optional)" value={test.picture.without} onChange={(e) => setPicture({ without: e.target.value })} />
            </div>
          </>
        ) : (
          <>
            <div className="mpg-field">
              <label htmlFor={`${ids}s`}>Instructions</label>
              <Textarea id={`${ids}s`} rows={4} placeholder="How the model should answer (optional)" value={test.system} onChange={(e) => set({ system: e.target.value })} />
            </div>
            <div className="mpg-field">
              <label htmlFor={`${ids}m`}>Message</label>
              <Textarea id={`${ids}m`} rows={4} placeholder="What every model is asked" value={test.message} onChange={(e) => set({ message: e.target.value })} />
            </div>
          </>
        )}
        <div className="mpg-ask__settings">
          <SegmentedToggle<Test["kind"]> value={test.kind} onChange={(kind) => set({ kind })}
            options={[{ value: "text", label: "Text", title: "Compare answers" }, { value: "picture", label: "Picture", title: "Compare pictures" }]} />
          {drawing ? (
            <>
              <label className="mpg-number">
                Size
                <Select value={String(test.picture.side ?? "auto")} onValueChange={(side) => setPicture({ side: side === "auto" ? null : Number(side) })}>
                  <SelectTrigger size="sm" aria-label="Size"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Automatic</SelectItem>
                    {SIDES.map((side) => <SelectItem key={side} value={String(side)}>{side} × {side}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>
              <NumberField label="Steps" hint="More steps take longer. Empty: what suits the model." empty="Automatic" value={test.picture.steps} min={1} max={150} step={1} onChange={(steps) => setPicture({ steps })} />
              <NumberField label="Guidance" hint="How closely the picture follows the description. Empty: what suits the model." empty="Automatic" value={test.picture.guidance} min={0} max={30} step={0.5} onChange={(guidance) => setPicture({ guidance })} />
              <NumberField label="Seed" hint="The same number gives the same picture again. Empty: another picture each time." empty="Random" value={test.picture.seed} min={0} max={2147483647} step={1} onChange={(seed) => setPicture({ seed })} />
            </>
          ) : (
            <>
              <NumberField label="Temperature" hint="0 always takes the likeliest word, 2 varies most." value={test.temperature} min={0} max={2} step={0.1} onChange={(temperature) => temperature !== null && set({ temperature })} />
              <NumberField label="Longest answer" hint="In tokens. A token is a word or a part of one." value={test.maxTokens} min={1} max={8192} step={1} onChange={(maxTokens) => maxTokens !== null && set({ maxTokens })} />
            </>
          )}
        </div>
      </section>
      <section className="mpg-columns" aria-label="Models">
        {chosen.map((id) => (
          <ModelColumn key={id} ctx={ctx} store={store} id={id} test={test} runs={runs.filter((run) => run.model === id)} live={running ? runner.live[id] : undefined}
            here={installed ? isHere(id) : null} canRun={ready} onRun={() => onRun([id])}
            onRemove={() => setModels(chosen.filter((other) => other !== id))} />
        ))}
        {!blocked && (
          <div className="mpg-add">
            {installed?.length === 0 ? (
              <>
                <p className="mpg-muted">{drawing ? "No image model on this computer yet." : "No text model on this computer yet."}</p>
                <Button variant="link" onClick={openModels}>Local models settings</Button>
              </>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" disabled={!installed}><Plus /> Add a model</Button></DropdownMenuTrigger>
                <DropdownMenuContent>
                  {rest.map((model) => (
                    <DropdownMenuItem key={model.id} title={model.id} onSelect={() => setModels([...chosen, model.id])}>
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

/** Keeps what is typed until it is a number in range; leaving the field puts the last good one back.
 *  With `empty` the field may be left empty, which is null; `empty` says what that means. */
function NumberField({ label, hint, empty, value, min, max, step, onChange }: {
  label: string; hint: string; empty?: string; value: number | null; min: number; max: number; step: number; onChange: (value: number | null) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="mpg-number" title={hint}>
      {label}
      <Input type="number" min={min} max={max} step={step} placeholder={empty} value={typed ?? String(value ?? "")} onBlur={() => setTyped(null)}
        onChange={(e) => {
          setTyped(e.target.value);
          const next = Number(e.target.value);
          // A number field gives no text for what is not a number yet.
          if (!e.target.value.trim()) {
            if (empty && !e.target.validity.badInput) onChange(null);
            return;
          }
          if (next >= min && next <= max && (step < 1 || Number.isInteger(next))) onChange(next);
        }} />
    </label>
  );
}
