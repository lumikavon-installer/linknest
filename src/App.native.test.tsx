// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppData } from "./lib/model";
import { createInitialData } from "./lib/seed";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  events: new Map<string, Set<() => void>>(),
  failSave: false,
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: native.invoke,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, callback: () => void) => {
    const listeners = native.events.get(event) ?? new Set();
    listeners.add(callback);
    native.events.set(event, listeners);
    return () => listeners.delete(callback);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => false,
    onResized: async () => () => {},
    onCloseRequested: async () => () => {},
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
  stat: vi.fn(),
}));
import App from "./App";
import { flushPendingSaves } from "./lib/platform";

let stored: AppData;
let revision = 0;
const copy = <T,>(value: T): T => structuredClone(value);
beforeEach(() => {
  native.invoke.mockReset();
  native.events.clear();
  native.failSave = false;
  const seed = createInitialData();
  stored = {
    ...seed,
    categories: seed.categories.slice(0, 1),
    groups: seed.groups.filter(
      (group) => group.categoryId === seed.categories[0].id,
    ),
    websites: seed.websites.filter((site) =>
      ["GitHub", "Notion"].includes(site.title),
    ),
  };
  revision = 0;
  native.invoke.mockImplementation(
    async (
      command: string,
      args?: { data: AppData; expectedRevision: string },
    ) => {
      if (command === "load_data")
        return { data: copy(stored), revision: String(revision) };
      if (command === "save_data") {
        if (native.failSave) {
          native.failSave = false;
          throw "磁盘暂时不可写";
        }
        if (args!.expectedRevision !== String(revision))
          throw "SYNC_LOCAL_CHANGED";
        stored = copy(args!.data);
        revision++;
        return String(revision);
      }
      if (command === "config_sync")
        return {
          registered: true,
          manager_running: true,
          enabled: true,
          auto_sync: true,
          manager_auto_sync: true,
          running: false,
          error_code: null,
          connection_error: null,
          last_synced_at: null,
          checked_at: "2026-11-16T10:00:00Z",
          endpoint: "local",
        };
      return null;
    },
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) =>
    window.clearTimeout(id),
  );
});
afterEach(async () => {
  cleanup();
  await flushPendingSaves().catch(() => {});
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-theme");
});
async function openApp() {
  render(<App />);
  await screen.findByRole("button", { name: "打开 GitHub" });
  await waitFor(() =>
    expect(native.events.get("linknest://data-changed")?.size).toBe(1),
  );
}
async function externalChange(
  update: (data: AppData) => void,
  event = "linknest://data-changed",
) {
  const next = copy(stored);
  update(next);
  stored = next;
  revision++;
  await act(async () => {
    native.events.get(event)?.forEach((listener) => listener());
  });
}

it("merges CLI changes into an unsaved live draft and retries without restoring a deleted row", async () => {
  const user = userEvent.setup();
  await openApp();
  const github = stored.websites.find((site) => site.title === "GitHub")!.id;
  native.failSave = true;
  await user.click(screen.getByRole("button", { name: "取消收藏 GitHub" }));
  await screen.findByText("更改暂未保存到本机");
  await externalChange((data) => {
    data.websites = data.websites.filter((site) => site.id === github);
    data.websites[0].description = "来自 CLI 的说明";
    data.categories[0].name = "CLI 工作台";
  });
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "打开 Notion" })).toBeNull(),
  );
  expect(screen.getByRole("button", { name: "收藏 GitHub" })).toBeTruthy();
  expect(screen.getByText("来自 CLI 的说明")).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
    "CLI 工作台",
  );
  await user.click(screen.getByRole("button", { name: "重试保存" }));
  await waitFor(() =>
    expect(screen.queryByText("更改暂未保存到本机")).toBeNull(),
  );
  expect(stored.websites).toHaveLength(1);
  expect(stored.websites[0]).toMatchObject({
    favorite: false,
    description: "来自 CLI 的说明",
  });
  expect(stored.categories[0].name).toBe("CLI 工作台");
});

it("keeps an open editor draft while applying external fields and shares sync status with settings", async () => {
  const user = userEvent.setup();
  await openApp();
  await user.click(screen.getByRole("button", { name: "GitHub 的更多操作" }));
  await user.click(screen.getByRole("menuitem", { name: "编辑 / 移动网站" }));
  const editor = within(screen.getByRole("dialog", { name: "编辑网站" }));
  await user.clear(editor.getByLabelText(/网站名称/));
  await user.type(editor.getByLabelText(/网站名称/), "本地 GitHub 草稿");
  await externalChange((data) => {
    data.websites[0].description = "外部的新描述";
    data.settings.theme = "dark";
  }, "linknest://settings-changed");
  expect((editor.getByLabelText(/网站名称/) as HTMLInputElement).value).toBe(
    "本地 GitHub 草稿",
  );
  expect(document.documentElement.dataset.theme).toBe("dark");
  await user.click(editor.getByRole("button", { name: "保存修改" }));
  await screen.findByRole("button", { name: "打开 本地 GitHub 草稿" });
  expect(stored.websites[0]).toMatchObject({
    title: "本地 GitHub 草稿",
    description: "外部的新描述",
  });
  const requests = native.invoke.mock.calls.filter(
    ([command]) => command === "config_sync",
  ).length;
  await user.click(
    screen.getAllByRole("button", { name: "偏好同步：偏好自动同步已开启" })[0],
  );
  expect(
    screen.getByRole("tab", { name: "偏好同步" }).getAttribute("aria-selected"),
  ).toBe("true");
  expect(
    native.invoke.mock.calls.filter(([command]) => command === "config_sync"),
  ).toHaveLength(requests);
});

it("does not recreate a CLI-deleted website when its older editor is saved", async () => {
  const user = userEvent.setup();
  await openApp();
  await user.click(screen.getByRole("button", { name: "GitHub 的更多操作" }));
  await user.click(screen.getByRole("menuitem", { name: "编辑 / 移动网站" }));
  const editor = within(screen.getByRole("dialog", { name: "编辑网站" }));
  await user.clear(editor.getByLabelText(/网站名称/));
  await user.type(editor.getByLabelText(/网站名称/), "不要丢失的草稿");
  await externalChange((data) => {
    data.websites = data.websites.filter((site) => site.title !== "GitHub");
  });
  await user.click(editor.getByRole("button", { name: "保存修改" }));
  expect((await editor.findByRole("alert")).textContent).toContain(
    "已在其他位置删除",
  );
  expect((editor.getByLabelText(/网站名称/) as HTMLInputElement).value).toBe(
    "不要丢失的草稿",
  );
  expect(
    native.invoke.mock.calls.filter(([command]) => command === "save_data"),
  ).toHaveLength(0);
  expect(stored.websites.map((site) => site.title)).toEqual(["Notion"]);
});
