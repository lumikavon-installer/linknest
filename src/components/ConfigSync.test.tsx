// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const bridge = vi.hoisted(() => ({ invoke: vi.fn(), desktop: true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: bridge.invoke }));
vi.mock("../lib/platform", () => ({ isDesktop: () => bridge.desktop }));
import { ConfigSync, ConfigSyncIndicator } from "./ConfigSync";
import { ConfigSyncProvider } from "../lib/configSync";
beforeEach(() => {
  bridge.invoke.mockReset();
  bridge.desktop = true;
});
afterEach(cleanup);
const initialStatus = () => ({
  registered: true,
  enabled: true,
  auto_sync: false,
  manager_auto_sync: true,
  manager_running: true,
  running: false,
  error_code: null as string | null,
  connection_error: null as string | null,
  last_synced_at: null as string | null,
  checked_at: "2026-11-14T10:00:00Z",
  endpoint: "local",
  navigation: {
    registered: true,
    enabled: true,
    auto_sync: false,
    manager_auto_sync: true,
    running: false,
    error_code: null as string | null,
    last_synced_at: null as string | null,
  },
});
function panel() {
  return render(
    <ConfigSyncProvider>
      <ConfigSyncIndicator onClick={() => {}} />
      <ConfigSync />
    </ConfigSyncProvider>,
  );
}

it("shares one status request, uses native controls and displays the resulting status", async () => {
  const status = initialStatus();
  bridge.invoke.mockImplementation(async (_command, params) => {
    if (params.action === "auto") {
      status.auto_sync = params.enabled;
      status.navigation.auto_sync = params.enabled;
    }
    if (params.action === "run") status.last_synced_at = "2026-11-14T10:15:00Z";
    return { ...status };
  });
  panel();
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "立即同步" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  expect(bridge.invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("switch", { name: "自动同步" }));
  await waitFor(() =>
    expect(bridge.invoke).toHaveBeenCalledWith("config_sync", {
      action: "auto",
      enabled: true,
    }),
  );
  await screen.findByRole("button", { name: "数据同步：数据自动同步已开启" });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "立即同步" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "立即同步" }));
  await screen.findByText(new Date("2026-11-14T10:15:00Z").toLocaleString());
  expect(bridge.invoke).toHaveBeenCalledWith("config_sync", {
    action: "run",
    enabled: undefined,
  });
});

it("explains manager downtime and permits reconnect and refresh without showing raw errors", async () => {
  bridge.invoke.mockResolvedValue({
    ...initialStatus(),
    manager_running: false,
    registered: false,
    enabled: false,
    error_code: "AGENT_UNAVAILABLE",
    connection_error: "socket private details",
  });
  panel();
  expect((await screen.findByRole("alert")).textContent).toContain(
    "同步管理器未运行",
  );
  expect(
    screen.queryByText(/AGENT_UNAVAILABLE|socket private details/),
  ).toBeNull();
  expect(
    (screen.getByRole("button", { name: "立即同步" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "刷新" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "重新连接" }));
  await waitFor(() =>
    expect(bridge.invoke).toHaveBeenCalledWith("config_sync", {
      action: "reconnect",
      enabled: undefined,
    }),
  );
});

it("shows the scope in browser preview without invoking native commands", () => {
  bridge.desktop = false;
  panel();
  expect(screen.getByText(/浏览器预览不连接同步管理器/)).toBeTruthy();
  expect(
    screen.getByText(/导航列表包括分类、分组、网站、收藏、标签和顺序/),
  ).toBeTruthy();
  expect(bridge.invoke).not.toHaveBeenCalled();
});

it("controls the two projects independently and syncs once when only navigation is enabled", async () => {
  const status = initialStatus();
  status.enabled = false;
  status.navigation.enabled = false;
  bridge.invoke.mockImplementation(async (_command, params) => {
    if (params.action === "navigation-enable")
      status.navigation.enabled = params.enabled;
    if (params.action === "enable") status.enabled = params.enabled;
    if (params.action === "run")
      status.navigation.last_synced_at = "2026-11-14T10:15:00Z";
    return { ...status, navigation: { ...status.navigation } };
  });
  panel();
  await screen.findByRole("button", { name: "数据同步：数据同步已关闭" });
  expect(
    (screen.getByRole("button", { name: "立即同步" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("switch", { name: "导航列表同步" }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("switch", { name: "导航列表同步" })
        .getAttribute("aria-checked"),
    ).toBe("true"),
  );
  expect(
    screen
      .getByRole("switch", { name: "偏好同步" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  expect(bridge.invoke).toHaveBeenCalledWith("config_sync", {
    action: "navigation-enable",
    enabled: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "立即同步" }));
  await screen.findByText(new Date("2026-11-14T10:15:00Z").toLocaleString());
  expect(
    bridge.invoke.mock.calls.filter(([, params]) => params.action === "run"),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("switch", { name: "偏好同步" }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("switch", { name: "偏好同步" })
        .getAttribute("aria-checked"),
    ).toBe("true"),
  );
  expect(
    screen
      .getByRole("switch", { name: "导航列表同步" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(bridge.invoke).toHaveBeenCalledWith("config_sync", {
    action: "enable",
    enabled: true,
  });
});

it("shows navigation sync failures and the size limit without raw codes or disabling local use", async () => {
  const status = initialStatus();
  status.navigation.error_code = "SYNC_FILE_TOO_LARGE";
  bridge.invoke.mockResolvedValue(status);
  panel();
  const problem = await screen.findByRole("alert");
  expect(problem.textContent).toContain("导航列表同步超过");
  expect(problem.textContent).toContain("1 MiB");
  expect(problem.textContent).toContain("本地使用不受影响");
  expect(screen.queryByText(/SYNC_FILE_TOO_LARGE/)).toBeNull();
  expect(
    (screen.getByRole("button", { name: "立即同步" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

it("shows partial automation and turns off both items without implying that navigation was already manual", async () => {
  const status = initialStatus();
  status.navigation.auto_sync = true;
  bridge.invoke.mockImplementation(async (_command, params) => {
    if (params.action === "auto") {
      status.auto_sync = params.enabled;
      status.navigation.auto_sync = params.enabled;
    }
    return { ...status, navigation: { ...status.navigation } };
  });
  panel();
  await screen.findByRole("button", { name: "数据同步：部分数据自动同步已开启" });
  expect(screen.getByRole("switch", { name: "自动同步" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText(/部分项目已允许自动同步/)).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "自动同步" }));
  await waitFor(() => expect(bridge.invoke).toHaveBeenCalledWith("config_sync", { action: "auto", enabled: false }));
  await screen.findByRole("button", { name: "数据同步：数据同步 · 手动" });
});

it("reflects navigation activity and keeps both toggles locked while either project runs", async () => {
  const status = initialStatus();
  status.navigation.running = true;
  bridge.invoke.mockResolvedValue(status);
  panel();
  await screen.findByRole("button", { name: "数据同步：正在同步数据…" });
  expect(
    (screen.getByRole("switch", { name: "偏好同步" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("switch", { name: "导航列表同步" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "正在同步…" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});
