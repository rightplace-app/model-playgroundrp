import { useEffect, useState } from "react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, useToast } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { Copy, Download, MoreHorizontal, Play, X } from "lucide-react";
import { messageOf, seconds, shortName, size, speed, type Live } from "./lib/measure.js";
import type { PictureSettings, Run, Store, Test } from "./lib/store.js";

const STAGES: Record<Live["stage"], string> = { waiting: "Waiting for its turn", starting: "Starting…", answering: "Answering…", making: "Making the picture…" };

/** The test has changed since this answer. */
const isOlder = (run: Run, test: Test): boolean =>
  run.picture
    ? run.message !== test.message || (Object.keys(run.picture) as (keyof PictureSettings)[]).some((key) => run.picture![key] !== test.picture[key])
    : run.system !== test.system || run.message !== test.message || run.temperature !== test.temperature || run.maxTokens !== test.maxTokens;

export function ModelColumn({ ctx, store, id, test, runs, live, here, canRun, onRun, onRemove }: {
  ctx: AppletCtx;
  store: Store;
  id: string;
  test: Test;
  /** Of this model, newest first. */
  runs: Run[];
  live: Live | undefined;
  /** On this computer; null while that is not known. */
  here: boolean | null;
  canRun: boolean;
  onRun: () => void;
  onRemove: () => void;
}) {
  const toast = useToast();
  const [chosen, setChosen] = useState<string | null>(null);
  const run = runs.find((other) => other.id === chosen) ?? runs[0];
  const name = shortName(id);
  const text = live ? live.text : run?.text ?? "";
  const facts = live || !run ? [] : factsOf(run);
  const older = !live && run !== undefined && isOlder(run, test);
  const picture = usePicture(store, live ? undefined : run);
  const save = async () => {
    try {
      const name = `${run?.message.trim().slice(0, 60) || "picture"}.png`;
      await ctx.methods["@rightplace/model-playground.savePicture"]!({ data: picture.data, name });
    } catch (error) {
      toast({ title: "The picture was not saved", message: messageOf(error), severity: "error" });
    }
  };
  const copy = async () => {
    await ctx.sdk.clipboard?.write(text);
    toast({ title: "Answer copied", severity: "success" });
  };

  return (
    <article className={`mpg-column${live ? " mpg-column--live" : ""}`} data-rp-id={id} data-rp-type="model-playground.answer" data-rp-label={name} data-rp-source={ctx.resourceId}>
      <header className="mpg-column__head">
        <div className="mpg-column__names">
          <h3 className="mpg-column__name" title={id}>{name}</h3>
          <div className="mpg-muted">{here === null ? "\u00a0" : here ? "On this computer" : "Not on this computer"}</div>
        </div>
        <Button variant="ghost" size="icon" disabled={!canRun || !here} title={`Run ${name}`} aria-label={`Run ${name}`} onClick={() => { setChosen(null); onRun(); }}><Play /></Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" title="More" aria-label={`More for ${name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {test.kind === "picture"
              ? <DropdownMenuItem disabled={!picture.data} onSelect={() => void save()}><Download /> Save picture…</DropdownMenuItem>
              : <DropdownMenuItem disabled={!text} onSelect={() => void copy()}><Copy /> Copy answer</DropdownMenuItem>}
            <DropdownMenuItem disabled={Boolean(live)} onSelect={onRemove}><X /> Remove from this test</DropdownMenuItem>
            {runs.length > 1 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{test.kind === "picture" ? "Earlier pictures" : "Earlier answers"}</DropdownMenuLabel>
                {runs.slice(0, 10).map((other) => (
                  <DropdownMenuItem key={other.id} onSelect={() => setChosen(other.id)}>
                    {new Date(other.at).toLocaleString()}{other.id === run?.id ? " (shown)" : ""}
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="mpg-column__answer" aria-live="polite">
        {live && !live.text && <span className="mpg-muted">{STAGES[live.stage]}{live.share ? ` ${Math.round(live.share * 100)}%` : ""}</span>}
        {!live && !run && <span className="mpg-muted">Not run yet</span>}
        {text}
        {picture.data && <img className="mpg-column__picture" src={`data:image/png;base64,${picture.data}`} alt={run?.message} />}
        {picture.lost && <p className="mpg-muted">This picture is no longer kept.</p>}
        {!live && run?.error && <p className="mpg-column__error">{run.error}</p>}
        {!live && run?.ended === "length" && <p className="mpg-muted">Cut at the longest answer you set.</p>}
        {!live && run?.ended === "stopped" && <p className="mpg-muted">Stopped before the end.</p>}
      </div>
      {(facts.length > 0 || older) && (
        <footer className="mpg-column__facts">
          {older && <p className="mpg-muted">Asked before you changed the test.</p>}
          {facts.map(([fact, value]) => <div key={fact} className="mpg-fact"><span className="mpg-muted">{fact}</span><span>{value}</span></div>)}
        </footer>
      )}
    </article>
  );
}

/** The picture of a finished run; `lost` when it is not kept any more. */
function usePicture(store: Store, run: Run | undefined): { data: string | null; lost: boolean } {
  const [read, setRead] = useState<{ id: string; data: string | null } | null>(null);
  const id = run?.picture && run.ended === "complete" ? run.id : null;
  useEffect(() => {
    if (!id) return;
    let current = true;
    const show = (data: string | null) => { if (current) setRead({ id, data }); };
    store.picture(id).then(show, () => show(null));
    return () => { current = false; };
  }, [id, store]);
  const here = id !== null && read?.id === id ? read : null;
  return { data: here?.data ?? null, lost: here !== null && here.data === null };
}

/** What was measured; the rest is left out. */
function factsOf(run: Run): [string, string][] {
  const all: [string, string | null][] = [
    ["Start", seconds(run.startMs)],
    ...(run.picture ? [["Made in", seconds(run.answerMs)] as [string, string | null]] : [["First word", seconds(run.firstMs)], ["Speed", speed(run)]] as [string, string | null][]),
    ["Memory", size(run.memoryBytes)],
  ];
  return all.filter((fact): fact is [string, string] => fact[1] !== null);
}
