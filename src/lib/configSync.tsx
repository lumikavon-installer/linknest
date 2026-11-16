import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "./platform";

export type SyncStatus = {
  registered: boolean;
  enabled: boolean;
  auto_sync: boolean;
  manager_auto_sync: boolean;
  running: boolean;
  manager_running: boolean;
  error_code: string | null;
  connection_error: string | null;
  last_synced_at: string | null;
  checked_at: string;
  endpoint: string;
};
type Action = "status" | "run" | "enable" | "auto" | "reconnect";
type SyncState = {
  status: SyncStatus | null;
  busy: boolean;
  error: string;
  desktop: boolean;
  run: (action: Action, enabled?: boolean) => Promise<void>;
};
const Context = createContext<SyncState | null>(null);

export function syncProblem(status: SyncStatus | null): string {
  if (!status) return "";
  if (!status.manager_running)
    return "同步管理器未运行。请启动 AI Config Manager，然后重新连接。";
  if (status.connection_error) return "暂时无法连接同步管理器，请重新连接。";
  if (!status.registered) return "尚未向同步管理器注册，请重新连接完成注册。";
  if (!status.error_code) return "";
  if (/AUTH|TOKEN|CREDENTIAL/i.test(status.error_code))
    return "同步账号需要重新登录，请在 AI Config Manager 中检查账号。";
  if (/NETWORK|TIMEOUT|UNAVAILABLE|CONNECTION/i.test(status.error_code))
    return "同步服务暂时不可用，请检查网络或稍后重试。";
  if (/CONFLICT|LOCAL_CHANGED/i.test(status.error_code))
    return "偏好在同步时发生变化，请刷新后重试。";
  if (/DISABLED/i.test(status.error_code))
    return "偏好同步已停用，请先启用同步。";
  return "上次同步未完成，请在管理器中检查同步设置后重试。";
}

export function syncSummary({
  desktop,
  status,
  busy,
  error,
}: Pick<SyncState, "desktop" | "status" | "busy" | "error">): string {
  if (!desktop) return "偏好同步 · 桌面版可用";
  if (!status) return busy ? "正在检查偏好同步…" : "偏好同步 · 暂不可用";
  if (status.running) return "正在同步偏好…";
  if (!status.manager_running) return "同步管理器未运行";
  if (error || status.connection_error || status.error_code)
    return "偏好同步需要处理";
  if (!status.registered) return "偏好同步待连接";
  if (!status.enabled) return "偏好同步已关闭";
  if (status.auto_sync && status.manager_auto_sync) return "偏好自动同步已开启";
  return "偏好同步 · 手动";
}

export function ConfigSyncProvider({ children }: { children: ReactNode }) {
  const desktop = isDesktop();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const alive = useRef(false);
  const run = useCallback(
    async (action: Action, enabled?: boolean) => {
      if (!desktop || lock.current) return;
      lock.current = true;
      setBusy(true);
      setError("");
      try {
        const result = await invoke<SyncStatus>("config_sync", {
          action,
          enabled,
        });
        if (!result || typeof result !== "object") throw new Error();
        if (alive.current) setStatus(result);
      } catch {
        if (alive.current)
          setError(
            "暂时无法连接同步管理器，请确认 AI Config Manager 已启动后重新连接。",
          );
      } finally {
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [desktop],
  );
  useEffect(() => {
    alive.current = true;
    if (!desktop)
      return () => {
        alive.current = false;
      };
    void run("status");
    const timer = window.setInterval(() => void run("status"), 30_000);
    const refresh = () => void run("status");
    window.addEventListener("focus", refresh);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [desktop, run]);
  return (
    <Context.Provider value={{ status, busy, error, desktop, run }}>
      {children}
    </Context.Provider>
  );
}

export function useConfigSync() {
  const state = useContext(Context);
  if (!state) throw new Error("ConfigSyncProvider is required");
  return state;
}
