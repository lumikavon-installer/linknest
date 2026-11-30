import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog";
import { readTextFile, stat, writeTextFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  MAX_BACKUP_BYTES,
  normalizeUrl,
  parseAppData,
  type AppData,
} from "./model";
import { conflictMessage, rebaseAppData } from "./rebase";
import { cleanupLegacyStarter } from "./starter";

const STORAGE_KEY = "linknest:data:v1";
const BACKUP_KEY = "linknest:data:backup:v1";
const DEFAULT_CLEANUP_KEY = "linknest:defaults-cleaned:v1";
const DEFAULT_CLEANUP_BACKUP_KEY = "linknest:data:before-default-cleanup:v1";
let saving: Promise<void> = Promise.resolve();
let latestSaveResult: Promise<void> = saving;
let browserStorageLoaded = false;
let lastBrowserSnapshot: string | null = null;
let browserStorageWarning: string | null = null;
type NativeDocument = { data: unknown; revision: string };
type Baseline = { data: AppData | null | undefined } | SaveIntent;
type SaveIntent = {
  snapshot: AppData;
  parent: Baseline;
  state: "pending" | "saved" | "failed";
  result?: AppData;
};
let nativeBase: Baseline = { data: undefined };
let nativeGeneration = 0;
// A queued child compares with its parent's intended snapshot. A later caller
// compares with the full saved result, including changes received from the CLI.
function captureBase(base = nativeBase): Baseline {
  if ("data" in base || base.state === "pending") return base;
  return base.state === "saved"
    ? { data: base.result! }
    : captureBase(base.parent);
}
function resolveBase(base: Baseline): AppData | null | undefined {
  if ("data" in base) return base.data;
  return base.state === "saved" ? base.snapshot : resolveBase(base.parent);
}

/** Read after queued saves and merge against the live draft at execution time. */
export function refreshAppData(
  getDraft: () => AppData | null,
): Promise<{ data: AppData | null; conflicts: string[] }> {
  const generation = nativeGeneration;
  const baseline = captureBase();
  const task = saving.then(async () => {
    const result = await invoke<NativeDocument>("load_data");
    const remote = result.data === null ? null : parseAppData(result.data);
    const draft = getDraft();
    // Earlier reads/writes in this queue may have updated the visible baseline.
    // A later queued write still needs the baseline captured before its draft.
    const before = resolveBase(
      generation === nativeGeneration ? captureBase() : baseline,
    );
    const merged =
      draft && before === null && remote
        ? { data: draft, conflicts: ["初始导航"] }
        : draft && before && remote
          ? rebaseAppData(draft, before, remote)
          : { data: remote ?? draft, conflicts: [] as string[] };
    if (generation === nativeGeneration && !merged.conflicts.length)
      nativeBase = { data: remote && structuredClone(remote) };
    return merged;
  });
  saving = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export function isDesktop(): boolean {
  return isTauri();
}

/**
 * Debug builds only. `import.meta.env.DEV` is true for the Vite dev server and
 * is statically replaced in production bundles, so the devtools UI disappears
 * from release builds along with the Rust inspector code.
 */
export function isDevBuild(): boolean {
  return import.meta.env.DEV;
}

/** Toggle the WebView2 inspector; returns whether it is now open. */
export async function toggleDevtools(): Promise<boolean> {
  if (!isDesktop()) {
    throw new Error("开发者工具仅在桌面开发构建中可用");
  }
  return invoke<boolean>("toggle_devtools");
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "未知错误";
}

function decodeBackup(text: string): AppData {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES)
    throw new Error("备份文件不能超过 10 MiB");
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/u, ""));
  } catch {
    throw new Error("文件不是有效的 JSON，请选择从 LinkNest 导出的备份");
  }
  return parseAppData(value);
}

// All cooperating browser windows serialize storage writes. The snapshot check
// also catches an older window that does not participate in this lock.
function withBrowserStorageLock<T>(task: () => T): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request("linknest:data:v1", async () => task());
  return Promise.resolve().then(task);
}

function migrateBrowserDefaults(data: AppData, original: string): AppData {
  if (window.localStorage.getItem(DEFAULT_CLEANUP_KEY) !== null) return data;
  // Compare the source fields before validation trims text or normalizes URLs.
  const cleaned = cleanupLegacyStarter(
    JSON.parse(original.replace(/^\uFEFF/u, "")) as AppData,
  );
  const changed =
    cleaned.categories.length !== data.categories.length ||
    cleaned.groups.length !== data.groups.length ||
    cleaned.websites.length !== data.websites.length;
  if (changed) {
    if (typeof navigator === "undefined" || !navigator.locks)
      throw new Error(
        "浏览器不支持安全清理所需的存储锁，请使用新版浏览器或桌面版。原数据已保留",
      );
    const backup = window.localStorage.getItem(DEFAULT_CLEANUP_BACKUP_KEY);
    if (backup === null)
      window.localStorage.setItem(DEFAULT_CLEANUP_BACKUP_KEY, original);
    else if (backup !== original)
      throw new Error(
        "清理前备份已存在且与当前导航不同，已停止清理并保留两份原数据",
      );
    if (window.localStorage.getItem(STORAGE_KEY) !== original)
      throw new Error("导航已在其他窗口更新，请刷新页面后再清理默认内容");
    const result = parseAppData(cleaned);
    const serialized = JSON.stringify(result);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    lastBrowserSnapshot = serialized;
    window.localStorage.setItem(DEFAULT_CLEANUP_KEY, "1");
    return result;
  }
  window.localStorage.setItem(DEFAULT_CLEANUP_KEY, "1");
  return data;
}

export async function loadAppData(): Promise<AppData | null> {
  if (isDesktop()) {
    try {
      const result = await invoke<NativeDocument>("load_data");
      const data = result.data === null ? null : parseAppData(result.data);
      nativeBase = { data: data && structuredClone(data) };
      nativeGeneration++;
      return data;
    } catch (error) {
      throw new Error(`无法读取本地导航：${errorText(error)}`);
    }
  }
  return withBrowserStorageLock(() => loadBrowserData());
}

function loadBrowserData(): AppData | null {
  let primary: string | null;
  let backup: string | null;
  try {
    primary = window.localStorage.getItem(STORAGE_KEY);
    backup = window.localStorage.getItem(BACKUP_KEY);
  } catch {
    throw new Error(
      "浏览器无法访问本地存储。请允许此页面存储数据，或使用桌面版",
    );
  }
  lastBrowserSnapshot = primary;
  browserStorageLoaded = true;
  browserStorageWarning = null;
  if (primary === null && backup === null) {
    try {
      window.localStorage.setItem(DEFAULT_CLEANUP_KEY, "1");
    } catch (error) {
      throw new Error(
        `无法记录默认内容清理状态，原数据已保留：${errorText(error)}`,
      );
    }
    return null;
  }
  if (primary !== null) {
    let data: AppData | undefined;
    try {
      data = decodeBackup(primary);
    } catch {
      /* Keep the original text untouched; try the prior known-good snapshot. */
    }
    if (data) {
      try {
        return migrateBrowserDefaults(data, primary);
      } catch (error) {
        throw new Error(
          `默认内容清理未完成，原始导航已备份或保留，请重试：${errorText(error)}`,
        );
      }
    }
  }
  if (backup !== null) {
    try {
      const recovered = decodeBackup(backup);
      browserStorageWarning =
        "主数据无法读取，已从上一份有效备份恢复。请检查内容并导出一份备份。";
      if (window.localStorage.getItem(DEFAULT_CLEANUP_KEY) === null)
        browserStorageWarning += "默认内容清理将在主数据恢复保存后重试。";
      return recovered;
    } catch {
      /* Report the corruption without replacing it with starter data. */
    }
  }
  throw new Error(
    "本地导航数据与自动备份均无法读取。原数据已保留，请导入有效的 JSON 备份恢复",
  );
}

/** A non-blocking notice after loadAppData recovers an earlier valid snapshot. */
export async function getStorageWarning(): Promise<string | null> {
  if (isDesktop()) return invoke<string | null>("storage_warning");
  return browserStorageWarning;
}

/** Capture an immutable validated snapshot immediately, then persist in invocation order. */
export function persistAppData(data: AppData): Promise<AppData> {
  let snapshot: AppData;
  try {
    snapshot = parseAppData(data);
  } catch (error) {
    const failure = saving.then(() => {
      throw error;
    });
    latestSaveResult = failure;
    saving = failure.catch(() => undefined);
    return failure;
  }
  const serialized = JSON.stringify(snapshot);
  const intent: SaveIntent = {
    snapshot,
    parent: captureBase(),
    state: "pending",
  };
  if (isDesktop()) {
    nativeBase = intent;
    nativeGeneration++;
  }
  const task = saving.then(async () => {
    if (isDesktop()) {
      try {
        const current = await invoke<NativeDocument>("load_data");
        const remote =
          current.data === null ? null : parseAppData(current.data);
        const base = resolveBase(intent.parent);
        if (base === null && remote)
          throw new Error(conflictMessage(["初始导航"]));
        const merged =
          remote && base
            ? rebaseAppData(snapshot, base, remote)
            : { data: snapshot, conflicts: [] };
        if (merged.conflicts.length)
          throw new Error(conflictMessage(merged.conflicts));
        await invoke("save_data", {
          data: merged.data,
          expectedRevision: current.revision,
        });
        intent.state = "saved";
        intent.result = merged.data;
        intent.parent = { data: merged.data };
        return structuredClone(merged.data);
      } catch (error) {
        intent.state = "failed";
        const message = errorText(error);
        throw new Error(
          `本地保存失败：${message.includes("SYNC_LOCAL_CHANGED") ? "导航刚刚在其他位置更新，草稿已保留，请重试保存。" : message}`,
        );
      }
    }
    return withBrowserStorageLock(() => {
      try {
        const previous = window.localStorage.getItem(STORAGE_KEY);
        if (browserStorageLoaded && previous !== lastBrowserSnapshot) {
          throw new Error(
            "导航已在其他窗口更新，请刷新页面后再编辑，避免覆盖新内容",
          );
        }
        if (previous !== null) {
          let validPrevious = false;
          try {
            decodeBackup(previous);
            validPrevious = true;
          } catch {
            /* Do not replace the recovery backup with damaged data. */
          }
          if (validPrevious) window.localStorage.setItem(BACKUP_KEY, previous);
        }
        window.localStorage.setItem(STORAGE_KEY, serialized);
        lastBrowserSnapshot = serialized;
        browserStorageLoaded = true;
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.startsWith("导航已在其他窗口")
        )
          throw error;
        throw new Error(
          `浏览器保存失败，可能已超出存储空间。请先导出备份：${errorText(error)}`,
        );
      }
      return snapshot;
    });
  });
  // A failed save is returned to its caller, but does not permanently poison the queue.
  latestSaveResult = task.then(() => undefined);
  saving = latestSaveResult.catch(() => undefined);
  return task;
}

/**
 * Await the latest stable save, including writes enqueued while waiting.
 * A terminal failure remains observable until a newer snapshot saves successfully.
 * Use this in Tauri's onCloseRequested before permitting the native window to close.
 */
export async function flushPendingSaves(): Promise<void> {
  while (true) {
    const observed = latestSaveResult;
    let failure: unknown;
    let rejected = false;
    try {
      await observed;
    } catch (error) {
      failure = error;
      rejected = true;
    }
    if (observed !== latestSaveResult) continue;
    if (rejected) throw failure;
    return;
  }
}

export async function openWebsite(value: string): Promise<void> {
  const url = normalizeUrl(value);
  if (isDesktop()) {
    try {
      await openUrl(url);
    } catch (error) {
      throw new Error(`无法打开网站：${errorText(error)}`);
    }
  } else {
    // Do not await anything before this call: it must retain the click's user activation.
    // Keep the returned handle long enough to detect a blocked popup, then cut
    // the opener reference synchronously (equivalent to noopener for the new page).
    const opened = window.open(url, "_blank");
    if (!opened) throw new Error("浏览器拦截了新窗口，请允许弹出窗口后重试。");
    try {
      opened.opener = null;
    } catch {
      /* The navigation may already have detached the handle. */
    }
  }
}

export async function exportBackup(data: AppData): Promise<boolean> {
  const snapshot = parseAppData(data);
  const prettyContent = JSON.stringify(snapshot, null, 2);
  const content =
    new TextEncoder().encode(prettyContent).byteLength <= MAX_BACKUP_BYTES
      ? prettyContent
      : JSON.stringify(snapshot);
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const filename = `linknest-backup-${day}.json`;
  if (isDesktop()) {
    const path = await saveDialog({
      title: "导出导航备份",
      defaultPath: filename,
      filters: [{ name: "LinkNest JSON 备份", extensions: ["json"] }],
    });
    if (path === null) return false;
    await writeTextFile(path, content);
    return true;
  }
  const blobUrl = URL.createObjectURL(
    new Blob([content], { type: "application/json;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Delayed revocation lets browsers finish accepting the download.
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
  return true;
}

function chooseBrowserFile(): Promise<File | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.display = "none";
    document.body.appendChild(input);
    let settled = false;
    let focusTimer: number | undefined;
    let pickerBlurred = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(focusTimer);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      input.remove();
      resolve(file);
    };
    const onBlur = () => {
      pickerBlurred = true;
    };
    const onFocus = () => {
      if (!pickerBlurred) return;
      focusTimer = window.setTimeout(
        () => finish(input.files?.[0] ?? null),
        600,
      );
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null), {
      once: true,
    });
    input.addEventListener("cancel", () => finish(null), { once: true });
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    try {
      input.click();
    } catch (error) {
      settled = true;
      window.clearTimeout(focusTimer);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      input.remove();
      reject(error);
    }
  });
}

export async function importBackup(): Promise<AppData | null> {
  if (isDesktop()) {
    const path = await openDialog({
      title: "导入导航备份",
      multiple: false,
      directory: false,
      filters: [{ name: "LinkNest JSON 备份", extensions: ["json"] }],
    });
    if (path === null) return null;
    if (typeof path !== "string") throw new Error("请仅选择一个 JSON 备份文件");
    const info = await stat(path);
    if (info.size > MAX_BACKUP_BYTES)
      throw new Error("备份文件不能超过 10 MiB");
    return decodeBackup(await readTextFile(path));
  }
  const file = await chooseBrowserFile();
  if (!file) return null;
  if (file.size > MAX_BACKUP_BYTES) throw new Error("备份文件不能超过 10 MiB");
  return decodeBackup(await file.text());
}

export async function dataLocation(): Promise<string> {
  if (isDesktop()) return invoke<string>("data_location");
  return "当前浏览器的本地存储；桌面版会保存为本机 JSON 文件";
}
