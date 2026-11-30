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

export type SyncItemStatus = {
  registered: boolean;
  enabled: boolean;
  auto_sync: boolean;
  manager_auto_sync: boolean;
  running: boolean;
  error_code: string | null;
  last_synced_at: string | null;
};
export type SyncStatus = SyncItemStatus & {
  navigation?: SyncItemStatus;
  manager_running: boolean;
  connection_error: string | null;
  checked_at: string;
  endpoint: string;
};
type Action =
  "status" | "run" | "enable" | "navigation-enable" | "auto" | "reconnect";
type SyncState = {
  status: SyncStatus | null;
  busy: boolean;
  error: string;
  desktop: boolean;
  run: (action: Action, enabled?: boolean) => Promise<void>;
};
const Context = createContext<SyncState | null>(null);

export function syncItemProblem(item: SyncItemStatus, name: string): string {
  if (item.error_code && /SIZE|LARGE|LIMIT|PAYLOAD/i.test(item.error_code))
    return `${name}超过同步管理器每项 1 MiB 的限制，未截断或上传。请导出备份并精简内容后重试；本地使用不受影响。`;
  if (!item.registered) return `${name}尚未注册，请重新连接。`;
  if (!item.error_code) return "";
  if (/AUTH|TOKEN|CREDENTIAL/i.test(item.error_code))
    return "同步账号需要重新登录，请在 AI Config Manager 中检查账号。";
  if (/NETWORK|TIMEOUT|UNAVAILABLE|CONNECTION/i.test(item.error_code))
    return "同步服务暂时不可用，请检查网络或稍后重试。";
  if (/CONFLICT|LOCAL_CHANGED/i.test(item.error_code))
    return `${name}在同步时发生变化，请刷新后重试。`;
  if (/DISABLED/i.test(item.error_code)) return `${name}已停用，请先启用同步。`;
  return `${name}上次同步未完成，请在管理器中检查设置后重试。本地使用不受影响。`;
}

export function syncProblem(status: SyncStatus | null): string {
  if (!status) return "";
  if (!status.manager_running)
    return "同步管理器未运行。请启动 AI Config Manager，然后重新连接。";
  if (status.connection_error) return "暂时无法连接同步管理器，请重新连接。";
  return [
    syncItemProblem(status, "偏好同步"),
    status.navigation ? syncItemProblem(status.navigation, "导航列表同步") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function syncSummary({
  desktop,
  status,
  busy,
  error,
}: Pick<SyncState, "desktop" | "status" | "busy" | "error">): string {
  if (!desktop) return "数据同步 · 桌面版可用";
  if (!status) return busy ? "正在检查数据同步…" : "数据同步 · 暂不可用";
  if (status.running || status.navigation?.running) return "正在同步数据…";
  if (!status.manager_running) return "同步管理器未运行";
  if (
    error ||
    status.connection_error ||
    status.error_code ||
    status.navigation?.error_code
  )
    return "数据同步需要处理";
  if (
    !status.registered ||
    (status.navigation && !status.navigation.registered)
  )
    return "数据同步待连接";
  const enabled = [status, status.navigation].filter((item) => item?.enabled);
  if (!enabled.length) return "数据同步已关闭";
  if (enabled.every((item) => item?.auto_sync && item.manager_auto_sync))
    return "数据自动同步已开启";
  if (enabled.some((item) => item?.auto_sync && item.manager_auto_sync))
    return "部分数据自动同步已开启";
  return "数据同步 · 手动";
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
            "同步操作未完成，请在 AI Config Manager 中检查连接和同步设置后重试。",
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
