import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactModule from "react";
import { BackupPanel } from "../ai-studio";

const hookState = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));

vi.mock("react", async (importOriginal) => {
  // Partial React mocking preserves createElement while providing deterministic hook state.
  const actual = await importOriginal<typeof ReactModule>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = hookState.cursor++;
      hookState.values[index] ??= initial;
      return [hookState.values[index], (value: unknown) => { hookState.values[index] = value; }];
    },
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };
});

vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQuery: vi.fn(),
}));

interface ElementNode {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
interface FileChangeEvent {
  target: {
    files: Array<{ text: () => Promise<string> }>;
    value: string;
  };
}

function elements(node: unknown): ElementNode[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node) || !("type" in node)) return [];
  const element = node as ElementNode;
  if (typeof element.type === "function") {
    return [element, ...elements((element.type as (props: ElementNode["props"]) => unknown)(element.props))];
  }
  return [element, ...elements(element.props.children)];
}

function textContent(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textContent((node as ElementNode).props.children);
  }
  return "";
}

describe("BackupPanel file read failures", () => {
  beforeEach(() => {
    hookState.values = [];
    hookState.cursor = 0;
  });

  it("shows file.text errors in ResultReport as an alert", async () => {
    const props = { invalidate: vi.fn(), notify: vi.fn(), askConfirm: vi.fn() };
    hookState.cursor = 0;
    const firstRender = BackupPanel(props);
    const input = elements(firstRender).find((element) => element.type === "input");
    expect(input).toBeDefined();
    const failure = new Error("simulated file read failure");
    const readEvent: FileChangeEvent = {
      target: {
        files: [{ text: () => Promise.reject(failure) }],
        value: "backup.json",
      },
    };

    await (input?.props["onChange"] as (event: FileChangeEvent) => Promise<void>)(readEvent);
    expect(readEvent.target.value).toBe("");
    expect(props.askConfirm).not.toHaveBeenCalled();

    hookState.cursor = 0;
    const secondRender = BackupPanel(props);
    const alert = elements(secondRender).find((element) => element.props["role"] === "alert");
    expect(alert).toBeDefined();
    expect(textContent(alert)).toContain("Berkas backup tidak dapat dibaca: simulated file read failure");
  });
});
