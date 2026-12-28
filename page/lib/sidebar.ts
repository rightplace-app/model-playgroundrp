// The tests, in RightPlace's left sidebar (`ctx.sdk.workspaces.setSidebar`).
import type { SidebarModel } from "@rightplace/applet-sdk/v2";
import type { Test } from "./store.js";

export const titleOf = (test: Pick<Test, "title">): string => test.title.trim() || "Untitled test";

export function buildSidebar({ title, tests, openId, loading }: { title: string; tests: Test[]; openId: string | null; loading: boolean }): SidebarModel {
  return {
    title,
    body: [
      {
        type: "section",
        id: "tests",
        label: "Tests",
        emptyText: "No tests yet.",
        ...(loading ? { loading: true } : {}),
        actions: [{ type: "button", id: "newTest", icon: "Plus", label: "New test" }],
        content: {
          type: "list",
          id: "test-list",
          multiSelect: false,
          selected: openId ? [openId] : [],
          items: tests.map((test) => ({ id: test.id, label: titleOf(test), icon: "FlaskConical" })),
        },
      },
    ],
  };
}
