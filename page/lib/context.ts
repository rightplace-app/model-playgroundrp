// "Copy context": a test handed to an agent as one short id.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { messageOf } from "./measure.js";
import { titleOf } from "./sidebar.js";
import type { Test } from "./store.js";

/** Answers why the line has no rpid, or null when it has one. */
export async function copyContext(ctx: AppletCtx, test: Test): Promise<string | null> {
  const title = titleOf(test);
  let line = `“${title}” (Model Playground test ${test.id})`;
  let without: string | null = null;
  try {
    const { rpid } = await ctx.sdk.contextIds!.create({
      kind: "model-playground.test",
      title,
      refs: [{ type: "model-playground.test", id: test.id, resourceId: ctx.resourceId, label: title }],
      text: "",
      ttlSeconds: 2_592_000,
      reuse: true,
    });
    line = `“${title}” (${rpid}, read it with \`rprp context ${rpid}\`)`;
  } catch (error) {
    without = messageOf(error);
  }
  await ctx.sdk.clipboard!.write(line);
  return without;
}
