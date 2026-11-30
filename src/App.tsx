import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  FolderOpen,
  Globe2,
  Grid2X2,
  LayoutGrid,
  List,
  Loader2,
  Menu,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  X,
  AlertCircle,
  RefreshCw,
  HardDrive,
} from "lucide-react";
import {
  type AppData,
  type Category,
  type Group,
  type Website,
  createId,
  mergeAppData,
  parseAppData,
  reorderItems,
  searchWebsites,
} from "./lib/model";
import { createInitialData } from "./lib/seed";
import {
  dragKind,
  readDrag,
  dropEdge,
  dropNavigation,
  type DragItem,
  type DropTarget,
} from "./lib/drag";
import {
  exportBackup,
  flushPendingSaves,
  getStorageWarning,
  importBackup,
  isDesktop,
  loadAppData,
  openWebsite,
  persistAppData,
  refreshAppData,
} from "./lib/platform";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { conflictMessage, rebaseAppData } from "./lib/rebase";
import { ConfigSyncProvider } from "./lib/configSync";
import { ConfigSyncIndicator } from "./components/ConfigSync";
import { QuickOpen } from "./components/QuickOpen";
import { version } from "../package.json";
import { formatShortcutForDisplay } from "./lib/shortcut";
import { BrandMark, CategoryIcon } from "./components/Icons";
import { TitleBar } from "./components/TitleBar";
import { ActionMenu, Modal } from "./components/Modal";
import {
  CategoryEditor,
  GroupEditor,
  WebsiteEditor,
} from "./components/Editors";
import { WebsiteCard } from "./components/WebsiteCard";
import { Settings, type SettingsSection } from "./components/Settings";
import {
  BatchManagement,
  SelectionToolbar,
  deletePlanned,
  deletionDescription,
  deletionPlan,
  useScopedSelection,
  type DeletionPlan,
  type Selection,
} from "./components/BatchManagement";

type View = "category" | "all" | "favorites" | "recent";
type Sort = "manual" | "name" | "visited";
type Dialog =
  | { kind: "website"; site?: Website }
  | { kind: "category"; category?: Category }
  | { kind: "group"; group?: Group }
  | { kind: "settings"; section?: SettingsSection }
  | { kind: "quick-open" }
  | { kind: "batch" }
  | { kind: "drop-site"; siteId: string; categoryId: string }
  | { kind: "import"; incoming: AppData }
  | {
      kind: "confirm";
      title: string;
      description: string;
      action: () => boolean | void;
      button?: string;
    };
type Notice = { message: string; error?: boolean };
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export default function App() {
  return (
    <ConfigSyncProvider>
      <Application />
    </ConfigSyncProvider>
  );
}

function Application() {
  const [data, setData] = useState<AppData | null>(null);
  const dataRef = useRef<AppData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "error">(
    "saved",
  );
  const [saveError, setSaveError] = useState("");
  const saveRevision = useRef(0);
  const [categoryId, setCategoryId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [view, setView] = useState<View>("category");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("manual");
  const [selecting, setSelecting] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia?.("(max-width: 860px)").matches || false,
  );
  const [searchLimit, setSearchLimit] = useState(120);
  const [dragItem, setDragItem] = useState<DragItem | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [dragDestination, setDragDestination] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.("(prefers-color-scheme: dark)").matches || false,
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const activeCategoryRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const mobileMenuRef = useRef<HTMLButtonElement | null>(null);
  const mobileOpenedRef = useRef(false);
  const settingsReturnFocus = useRef<HTMLElement | null>(null);
  const appliedToggleShortcut = useRef<string | null>(null);
  const notify = useCallback(
    (message: string, error = false) => setNotice({ message, error }),
    [],
  );

  const persist = useCallback((next: AppData) => {
    const before = dataRef.current;
    const revision = ++saveRevision.current;
    setSaveStatus("saving");
    setSaveError("");
    const task = persistAppData(next);
    // Keep the rejection observable for callers that await it, while avoiding
    // unhandled rejections from optimistic call sites.
    void task.catch(() => undefined);
    const settled = task.then(
      (saved) => {
        if (dataRef.current && before) {
          const updated =
            dataRef.current === before
              ? saved
              : rebaseAppData(dataRef.current, before, saved).data;
          dataRef.current = updated;
          setData(updated);
        }
        if (revision === saveRevision.current) setSaveStatus("saved");
      },
      (e) => {
        if (revision === saveRevision.current) {
          setSaveStatus("error");
          setSaveError(errorText(e));
        }
      },
    );
    return { task, settled };
  }, []);
  const commit = useCallback(
    (update: (current: AppData) => AppData, message?: string) => {
      if (!dataRef.current) return false;
      try {
        const next = parseAppData(update(dataRef.current));
        dataRef.current = next;
        setData(next);
        const { task } = persist(next);
        if (message)
          void task.then(() => notify(message)).catch(() => undefined);
        return true;
      } catch (e) {
        notify(errorText(e), true);
        return false;
      }
    },
    [notify, persist],
  );
  const commitAndWait = useCallback(
    async (update: (current: AppData) => AppData, message?: string) => {
      const before = dataRef.current;
      if (!before) return false;
      let next: AppData;
      try {
        next = parseAppData(update(before));
      } catch (e) {
        notify(errorText(e), true);
        return false;
      }
      // Write first. If storage rejects, the in-memory tree stays untouched,
      // so a dismissed dialog cannot leave phantom rows behind.
      const { task } = persist(next);
      try {
        await task;
      } catch {
        return false;
      }
      if (message) notify(message);
      return true;
    },
    [notify, persist],
  );

  const initialize = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const existing = await loadAppData();
      const next = existing || createInitialData();
      dataRef.current = next;
      setData(next);
      setCategoryId(next.categories[0]?.id || "");
      setGroupId(
        next.groups.find((g) => g.categoryId === next.categories[0]?.id)?.id ||
          "",
      );
      if (!existing) persist(next);
      try {
        const warning = await getStorageWarning();
        if (warning) notify(warning, true);
      } catch {
        // A warning lookup failure must not hide readable navigation data.
      }
    } catch (e) {
      setLoadError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [notify, persist]);
  const recoverFromBackup = useCallback(async () => {
    setRecovering(true);
    setRecoverError("");
    try {
      const incoming = await importBackup();
      if (!incoming) return;
      const { task } = persist(incoming);
      let restored: AppData;
      try {
        restored = await task;
      } catch {
        setRecoverError(
          "备份已读取，但未能写入本机。请检查浏览器存储权限或空间后重试。",
        );
        return;
      }
      dataRef.current = restored;
      setData(restored);
      setLoadError("");
      setCategoryId(restored.categories[0]?.id || "");
      setGroupId(
        restored.groups.find((g) => g.categoryId === restored.categories[0]?.id)
          ?.id || "",
      );
      setView("all");
      setQuery("");
      notify("已从备份恢复导航");
    } catch (e) {
      setRecoverError(errorText(e));
    } finally {
      setRecovering(false);
    }
  }, [notify, persist]);
  useEffect(() => {
    void initialize();
  }, [initialize]);
  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    const refresh = () =>
      void refreshAppData(() => dataRef.current)
        .then(({ data: next, conflicts }) => {
          if (disposed || !next || !dataRef.current) return;
          dataRef.current = next;
          setData(next);
          if (conflicts.length) {
            setSaveStatus("error");
            setSaveError(conflictMessage(conflicts));
          }
        })
        .catch((e) => {
          if (!disposed) notify(errorText(e), true);
        });
    const subscriptions = [
      listen("linknest://settings-changed", refresh),
      listen("linknest://data-changed", refresh),
    ];
    void Promise.all(subscriptions)
      .then(() => {
        if (!disposed) refresh();
      })
      .catch((e) => {
        if (!disposed) notify(errorText(e), true);
      });
    return () => {
      disposed = true;
      subscriptions.forEach(
        (subscription) =>
          void subscription.then((stop) => stop()).catch(() => {}),
      );
    };
  }, [notify]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(
      () => setNotice(null),
      notice.error ? 9000 : 3500,
    );
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 860px)");
    const onChange = () => {
      setIsMobile(media.matches);
      if (!media.matches) setMobileOpen(false);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!isMobile) return;
    if (mobileOpen) {
      mobileOpenedRef.current = true;
      requestAnimationFrame(() =>
        sidebarRef.current?.querySelector<HTMLElement>("a, button")?.focus(),
      );
    } else if (mobileOpenedRef.current) {
      mobileOpenedRef.current = false;
      requestAnimationFrame(() => mobileMenuRef.current?.focus());
    }
  }, [isMobile, mobileOpen]);
  useEffect(() => {
    if (data && data.categories.length === 0 && view === "category")
      setView("all");
  }, [data, view]);
  const theme =
    data?.settings.theme === "system"
      ? systemDark
        ? "dark"
        : "light"
      : data?.settings.theme || "light";
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  // The frameless desktop window has no use for the WebView context menu
  // (Reload / Save as / Inspect); keep right-click inert everywhere.
  useEffect(() => {
    const suppress = (event: MouseEvent) => event.preventDefault();
    window.addEventListener("contextmenu", suppress);
    return () => window.removeEventListener("contextmenu", suppress);
  }, []);
  useEffect(() => {
    if (isDesktop()) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (saveStatus === "saving" || saveStatus === "error") {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [saveStatus]);
  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let closing = false;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (closing) {
          event.preventDefault();
          return;
        }
        closing = true;
        try {
          await flushPendingSaves();
        } catch (error) {
          event.preventDefault();
          closing = false;
          notify(
            `更改尚未保存，窗口已保留。请重试保存或导出备份：${errorText(error)}`,
            true,
          );
          return;
        }
        if (dataRef.current?.settings.closeToTray) {
          event.preventDefault();
          closing = false;
          try {
            await invoke("hide_main_window");
            notify("已最小化到系统托盘");
          } catch (error) {
            notify(`无法隐藏到系统托盘：${errorText(error)}`, true);
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((error) =>
        notify(`无法启用关闭前保存检查：${errorText(error)}`, true),
      );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [notify]);
  useEffect(() => {
    if (!isDesktop() || !data) return;
    void invoke("set_autostart", {
      enabled: data.settings.autoStart,
    }).catch((error) =>
      notify(`无法更新开机自启动设置：${errorText(error)}`, true),
    );
  }, [data?.settings.autoStart, notify]);
  // The global toggle chord is owned by Rust so it also works while the
  // window is hidden; rebinding only needs to re-sync the OS registration.
  useEffect(() => {
    if (!isDesktop() || !data) return;
    const shortcut = data.settings.toggleShortcut;
    let disposed = false;
    void invoke("set_toggle_shortcut", {
      shortcut,
      previous: appliedToggleShortcut.current,
    })
      .then(() => {
        if (!disposed) appliedToggleShortcut.current = shortcut;
      })
      .catch((error) => {
        if (disposed) return;
        notify(
          `无法注册全局快捷键 ${formatShortcutForDisplay(shortcut)}：${errorText(error)}`,
          true,
        );
      });
    return () => {
      disposed = true;
    };
  }, [data?.settings.toggleShortcut, notify]);
  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("linknest://quit", async () => {
      try {
        await flushPendingSaves();
      } catch (error) {
        const win = getCurrentWindow();
        await win.show();
        await win.setFocus();
        notify(
          `更改尚未保存，已取消退出。请重试保存或导出备份：${errorText(error)}`,
          true,
        );
        return;
      }
      try {
        await invoke("quit_app");
      } catch (error) {
        notify(`无法退出应用：${errorText(error)}`, true);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [notify]);

  const category =
    data?.categories.find((c) => c.id === categoryId) || data?.categories[0];
  const groups = useMemo(
    () => data?.groups.filter((g) => g.categoryId === category?.id) || [],
    [data, category?.id],
  );
  const group = groups.find((g) => g.id === groupId) || groups[0];
  const groupById = useMemo(
    () => new Map((data?.groups || []).map((item) => [item.id, item])),
    [data],
  );
  const categoryById = useMemo(
    () => new Map((data?.categories || []).map((item) => [item.id, item])),
    [data],
  );
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const site of data?.websites || []) {
      const categoryId = groupById.get(site.groupId)?.categoryId;
      if (categoryId) counts.set(categoryId, (counts.get(categoryId) || 0) + 1);
    }
    return counts;
  }, [data, groupById]);
  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const site of data?.websites || [])
      counts.set(site.groupId, (counts.get(site.groupId) || 0) + 1);
    return counts;
  }, [data]);
  const favoriteCount = useMemo(
    () => data?.websites.filter((site) => site.favorite).length || 0,
    [data],
  );
  const isSearch = query.trim().length > 0;
  const canReorder =
    !selecting &&
    view === "category" &&
    !isSearch &&
    sort === "manual" &&
    !!group;
  // "最近访问" always orders by visit time, including while searching, so the
  // disabled sort control and the rendered order can never disagree.
  const effectiveSort: Sort = view === "recent" ? "visited" : sort;
  const visibleSites = useMemo(() => {
    if (!data) return [];
    let sites = isSearch
      ? searchWebsites(data, query)
      : view === "all"
        ? data.websites
        : view === "favorites"
          ? data.websites.filter((s) => s.favorite)
          : view === "recent"
            ? data.websites.filter((s) => s.lastVisitedAt)
            : data.websites.filter((s) => s.groupId === group?.id);
    if (effectiveSort === "visited")
      sites = [...sites].sort(
        (a, b) =>
          (b.lastVisitedAt ? Date.parse(b.lastVisitedAt) : 0) -
          (a.lastVisitedAt ? Date.parse(a.lastVisitedAt) : 0),
      );
    else if (effectiveSort === "name")
      sites = [...sites].sort((a, b) =>
        a.title.localeCompare(b.title, "zh-CN"),
      );
    return sites;
  }, [data, group?.id, isSearch, query, effectiveSort, view]);
  const shownSites =
    visibleSites.length > searchLimit
      ? visibleSites.slice(0, searchLimit)
      : visibleSites;
  const siteSelection = useScopedSelection(
    JSON.stringify([view, category?.id, group?.id, query, effectiveSort]),
    visibleSites.map((site) => site.id),
  );
  const categorySiteCount = categoryCounts.get(category?.id || "") || 0;
  useEffect(() => {
    setSearchLimit(120);
  }, [query, view, group?.id, effectiveSort]);
  useEffect(() => {
    const row = activeCategoryRef.current;
    if (typeof row?.scrollIntoView === "function")
      row.scrollIntoView({ block: "nearest" });
  }, [category?.id, isMobile]);

  const selectCategory = (id: string) => {
    setCategoryId(id);
    setGroupId(data?.groups.find((g) => g.categoryId === id)?.id || "");
    setView("category");
    setQuery("");
    setMobileOpen(false);
  };
  const selectView = (next: View) => {
    setView(next);
    setQuery("");
    setMobileOpen(false);
  };
  const openSettings = (section?: SettingsSection) => {
    settingsReturnFocus.current = document.activeElement as HTMLElement | null;
    setDialog({ kind: "settings", section });
  };
  const addWebsite = useCallback(() => {
    const current = dataRef.current;
    if (!current) return;
    if (!current.categories.length) {
      setDialog({ kind: "category" });
      notify("先创建一个分类，就可以开始收藏网站。");
    } else if (
      (view === "category" && !isSearch && !group) ||
      !current.groups.length
    ) {
      setDialog({ kind: "group" });
      notify("先添加一个分组，再放入网站。");
    } else {
      // In aggregate/search views the current category is not visible, so the
      // editor starts without a target and asks the user to choose one.
      setDialog({ kind: "website" });
    }
  }, [group, isSearch, notify, view]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog or menu already handled this key; do not clear the query too.
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        if (!dialog) {
          setMobileOpen(false);
          setDialog({ kind: "quick-open" });
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!dialog) {
          if (mobileOpen) setMobileOpen(false);
          requestAnimationFrame(() => {
            searchRef.current?.focus();
            searchRef.current?.select();
          });
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (!dialog) {
          if (mobileOpen) setMobileOpen(false);
          addWebsite();
        }
      }
      if (e.key === "Escape" && !dialog) {
        if (mobileOpen) {
          setMobileOpen(false);
          return;
        }
        if (selecting) {
          siteSelection.clear();
          setSelecting(false);
          return;
        }
        setQuery("");
        searchRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addWebsite, dialog, mobileOpen, selecting, siteSelection.clear]);

  const saveWebsite = async (site: Website) => {
    const previous = dataRef.current?.websites.find((s) => s.id === site.id);
    if (dialog?.kind === "website" && dialog.site && !previous)
      throw new Error(
        "这个网站已在其他位置删除。编辑草稿仍保留，请关闭编辑器后检查导航。",
      );
    if (dialog?.kind === "website" && dialog.site && previous) {
      const current = dataRef.current!;
      const base = {
        ...current,
        websites: current.websites.map((item) =>
          item.id === site.id ? dialog.site! : item,
        ),
      };
      const draft = {
        ...base,
        websites: base.websites.map((item) =>
          item.id === site.id ? site : item,
        ),
      };
      const merged = rebaseAppData(draft, base, current);
      if (merged.conflicts.length)
        throw new Error(conflictMessage(merged.conflicts));
      site = merged.data.websites.find((item) => item.id === site.id)!;
    }
    const exists = !!previous;
    const wasSearching = isSearch;
    const cameFromCategory = view === "category";
    const removalIndex = visibleSites.findIndex((s) => s.id === site.id);
    const leavesFavorites =
      view === "favorites" &&
      !isSearch &&
      !!previous?.favorite &&
      !site.favorite;
    if (
      !(await commitAndWait(
        (d) => ({
          ...d,
          websites: exists
            ? d.websites.map((s) => (s.id === site.id ? site : s))
            : [...d.websites, site],
        }),
        exists ? "网站已更新" : "网站已添加",
      ))
    )
      return false;
    setDialog(null);
    const destination = dataRef.current?.groups.find(
      (g) => g.id === site.groupId,
    );
    if (destination) {
      setCategoryId(destination.categoryId);
      setGroupId(destination.id);
    }
    // Keep the user's context in aggregate and search views. Only a save made
    // while browsing a category naturally returns to that category view.
    if (!wasSearching && cameFromCategory) {
      setView("category");
      setQuery("");
    } else if (leavesFavorites) {
      focusAfterRemoval(removalIndex);
    }
    return true;
  };
  const saveCategory = async (item: Category) => {
    const exists = dataRef.current?.categories.some((c) => c.id === item.id);
    if (dialog?.kind === "category" && dialog.category) {
      if (!exists)
        throw new Error(
          "这个分类已在其他位置删除。编辑草稿仍保留，请关闭编辑器后检查导航。",
        );
      const current = dataRef.current!;
      const base = {
        ...current,
        categories: current.categories.map((value) =>
          value.id === item.id ? dialog.category! : value,
        ),
      };
      const merged = rebaseAppData(
        {
          ...base,
          categories: base.categories.map((value) =>
            value.id === item.id ? item : value,
          ),
        },
        base,
        current,
      );
      if (merged.conflicts.length)
        throw new Error(conflictMessage(merged.conflicts));
      item = merged.data.categories.find((value) => value.id === item.id)!;
    }
    const wasActive = categoryId === item.id;
    const firstGroup: Group = {
      id: createId("group"),
      categoryId: item.id,
      name: "常用网站",
      createdAt: new Date().toISOString(),
    };
    if (
      !(await commitAndWait(
        (d) => ({
          ...d,
          categories: exists
            ? d.categories.map((c) => (c.id === item.id ? item : c))
            : [...d.categories, item],
          groups: exists ? d.groups : [...d.groups, firstGroup],
        }),
        exists ? "分类已更新" : "分类已创建",
      ))
    )
      return false;
    setDialog(null);
    if (!exists) {
      setCategoryId(item.id);
      setGroupId(firstGroup.id);
      setView("category");
      setQuery("");
      return true;
    }
    if (wasActive) {
      const stillExists = dataRef.current?.groups.some(
        (g) => g.id === groupId && g.categoryId === item.id,
      );
      if (!stillExists)
        setGroupId(
          dataRef.current?.groups.find((g) => g.categoryId === item.id)?.id ||
            "",
        );
    }
    // Editing a category's metadata no longer resets the selected group, and
    // editing a non-active category does not steal the current view.
    return true;
  };
  const saveGroup = async (item: Group) => {
    const exists = dataRef.current?.groups.some((g) => g.id === item.id);
    if (dialog?.kind === "group" && dialog.group) {
      if (!exists)
        throw new Error(
          "这个分组已在其他位置删除。编辑草稿仍保留，请关闭编辑器后检查导航。",
        );
      const current = dataRef.current!;
      const base = {
        ...current,
        groups: current.groups.map((value) =>
          value.id === item.id ? dialog.group! : value,
        ),
      };
      const merged = rebaseAppData(
        {
          ...base,
          groups: base.groups.map((value) =>
            value.id === item.id ? item : value,
          ),
        },
        base,
        current,
      );
      if (merged.conflicts.length)
        throw new Error(conflictMessage(merged.conflicts));
      item = merged.data.groups.find((value) => value.id === item.id)!;
    }
    if (
      !(await commitAndWait(
        (d) => ({
          ...d,
          groups: exists
            ? d.groups.map((g) => (g.id === item.id ? item : g))
            : [...d.groups, item],
        }),
        exists ? "分组已更新" : "分组已创建",
      ))
    )
      return false;
    setDialog(null);
    setCategoryId(item.categoryId);
    setGroupId(item.id);
    setView("category");
    setQuery("");
    return true;
  };
  const confirm = (
    title: string,
    description: string,
    action: () => boolean | void,
    button = "确认删除",
  ) => setDialog({ kind: "confirm", title, description, action, button });
  const focusAfterRemoval = (index: number) =>
    requestAnimationFrame(() => {
      const stars = document.querySelectorAll<HTMLButtonElement>(
        ".site-card .favorite",
      );
      if (stars.length)
        stars[Math.min(Math.max(index, 0), stars.length - 1)]?.focus();
      else
        document
          .querySelector<HTMLButtonElement>(".empty-state button")
          ?.focus();
    });
  const focusAfterGroupRemoval = (index: number) =>
    requestAnimationFrame(() => {
      const tabs = document.querySelectorAll<HTMLButtonElement>(
        '.group-tab button[role="tab"]',
      );
      if (tabs.length)
        tabs[Math.min(Math.max(index, 0), tabs.length - 1)]?.focus();
      else document.querySelector<HTMLButtonElement>(".add-group")?.focus();
    });
  const focusAfterCategoryRemoval = (index: number) =>
    requestAnimationFrame(() => {
      const buttons = document.querySelectorAll<HTMLButtonElement>(
        ".category-row .category-button",
      );
      if (buttons.length)
        buttons[Math.min(Math.max(index, 0), buttons.length - 1)]?.focus();
      else document.querySelector<HTMLButtonElement>(".add-category")?.focus();
    });
  const deleteWebsite = (site: Website) => {
    const index = visibleSites.findIndex((s) => s.id === site.id);
    const action = () => {
      if (
        commit(
          (d) => ({
            ...d,
            websites: d.websites.filter((s) => s.id !== site.id),
          }),
          "网站已删除",
        )
      )
        focusAfterRemoval(index);
    };
    if (data?.settings.confirmBeforeDelete)
      confirm(
        `删除「${site.title}」？`,
        "该网站会从导航中移除。需要保留时，可先在设置中导出备份。",
        action,
      );
    else action();
  };
  const deleteSelection = (plan: DeletionPlan) => {
    const current = dataRef.current;
    if (
      !current ||
      deletionPlan(current, plan.selection).signature !== plan.signature
    )
      return false;
    return commit((d) => deletePlanned(d, plan), "所选内容已删除");
  };
  const confirmSelection = (
    selection: Selection,
    title: string,
    afterDelete?: () => void,
    changed = false,
  ) => {
    if (!dataRef.current) return;
    const plan = deletionPlan(dataRef.current, selection);
    confirm(
      title,
      `${changed ? "导航内容已变化，请核对最新数量后重新确认。" : ""}${deletionDescription(plan)}`,
      () => {
        if (!deleteSelection(plan)) {
          confirmSelection(selection, title, afterDelete, true);
          return false;
        }
        afterDelete?.();
      },
    );
  };
  const deleteCategory = (item: Category) => {
    const index = data?.categories.findIndex((c) => c.id === item.id) ?? -1;
    confirmSelection(
      { categories: [item.id] },
      `删除分类「${item.name}」？`,
      () => focusAfterCategoryRemoval(index),
    );
  };
  const deleteGroup = (item: Group) => {
    const index = groups.findIndex((g) => g.id === item.id);
    confirmSelection({ groups: [item.id] }, `删除分组「${item.name}」？`, () =>
      focusAfterGroupRemoval(index),
    );
  };
  const moveInArray = (
    kind: "categories" | "groups" | "websites",
    id: string,
    direction: -1 | 1,
    ids: string[],
  ) => {
    const i = ids.indexOf(id);
    const target = ids[i + direction];
    if (!target) return;
    commit((d) => ({
      ...d,
      [kind]: reorderItems(d[kind] as { id: string }[], id, target),
    }));
  };
  const openSite = async (site: Website) => {
    try {
      await openWebsite(site.url);
      commit((d) => ({
        ...d,
        websites: d.websites.map((s) =>
          s.id === site.id
            ? {
                ...s,
                visitCount: s.visitCount + 1,
                lastVisitedAt: new Date().toISOString(),
              }
            : s,
        ),
      }));
      return true;
    } catch (e) {
      notify(errorText(e), true);
      return false;
    }
  };
  const copyUrl = async (url: string) => {
    const fallbackCopy = () => {
      const field = document.createElement("textarea");
      field.value = url;
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand("copy");
      field.remove();
      if (!ok) throw new Error("当前环境不支持复制");
    };
    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(url);
        } catch {
          // Permission denial (insecure context or headless browser) still
          // has a usable, non-privileged fallback.
          fallbackCopy();
        }
      } else {
        fallbackCopy();
      }
      notify("网址已复制");
    } catch {
      notify("复制失败，请打开网站编辑器手动选择网址复制。", true);
    }
  };
  const doExport = async () => {
    if (!dataRef.current) return;
    setBusy(true);
    try {
      if (await exportBackup(dataRef.current)) notify("备份已导出");
    } catch (e) {
      notify(errorText(e), true);
    } finally {
      setBusy(false);
    }
  };
  const doImport = async () => {
    setBusy(true);
    try {
      const incoming = await importBackup();
      if (incoming) {
        setImportMode("merge");
        setReplaceConfirmed(false);
        setDialog({ kind: "import", incoming });
      }
    } catch (e) {
      notify(errorText(e), true);
    } finally {
      setBusy(false);
    }
  };
  const endDrag = () => {
    setDragItem(null);
    setDropTarget(null);
    setDragDestination("");
  };
  const startDrag = (e: DragEvent, source: DragItem) => {
    if (selecting) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    e.dataTransfer.setData(`text/linknest-${source.kind}`, source.id);
    e.dataTransfer.effectAllowed = "move";
    setDragItem(source);
  };
  const moveNavigation = (
    source: DragItem,
    target: DropTarget,
    nextData = dataRef.current,
  ) => {
    if (!nextData) return false;
    try {
      const next = dropNavigation(nextData, source, target);
      if (next === nextData) return true;
      if (
        !commit(
          () => next,
          source.kind === "category"
            ? "分类顺序已更新"
            : source.kind === "group"
              ? "分组已移动"
              : "网站已移动",
        )
      )
        return false;
      const destination =
        source.kind === "group"
          ? next.groups.find((item) => item.id === source.id)
          : source.kind === "site"
            ? next.groups.find(
                (item) =>
                  item.id ===
                  next.websites.find((site) => site.id === source.id)?.groupId,
              )
            : undefined;
      if (destination) {
        setCategoryId(destination.categoryId);
        setGroupId(destination.id);
        setView("category");
        setQuery("");
      }
      return true;
    } catch (error) {
      notify(errorText(error), true);
      return false;
    }
  };
  const dragOver = (
    e: DragEvent<HTMLElement>,
    target: DragItem,
    horizontal = false,
  ) => {
    const kind = dragKind(e.dataTransfer);
    if (selecting || !kind || (target.kind === "group" && kind === "category"))
      return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const edge =
      kind === target.kind
        ? dropEdge(e.currentTarget, e.clientX, e.clientY, horizontal)
        : undefined;
    setDropTarget((previous) =>
      previous?.kind === target.kind &&
      previous.id === target.id &&
      previous.edge === edge
        ? previous
        : { ...target, edge },
    );
    if (kind === "site" && target.kind === "category")
      setDragDestination(target.id);
  };
  const leaveDrop = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null))
      setDropTarget(null);
  };
  const navigationDrop = (
    e: DragEvent<HTMLElement>,
    target: DragItem,
    horizontal = false,
  ) => {
    const source = readDrag(e.dataTransfer);
    if (selecting || !source) return;
    e.preventDefault();
    e.stopPropagation();
    endDrag();
    if (source.kind === "site" && target.kind === "category") {
      const current = dataRef.current;
      if (
        !current?.categories.some((item) => item.id === target.id) ||
        !current.websites.some((item) => item.id === source.id)
      ) {
        notify("拖动的网站或目标分类已变化，请重新拖动。", true);
        return;
      }
      const destinations = current.groups.filter(
        (item) => item.categoryId === target.id,
      );
      if (destinations.length === 1)
        moveNavigation(source, { kind: "group", id: destinations[0].id });
      else
        setDialog({
          kind: "drop-site",
          siteId: source.id,
          categoryId: target.id,
        });
    } else
      moveNavigation(source, {
        ...target,
        edge:
          source.kind === target.kind
            ? dropEdge(e.currentTarget, e.clientX, e.clientY, horizontal)
            : undefined,
      });
  };
  const dropClass = (kind: DragItem["kind"], id: string) =>
    dropTarget?.kind === kind && dropTarget.id === id
      ? `drag-over ${dropTarget.edge ? `drop-${dropTarget.edge}` : "drop-inside"}`
      : "";
  const finishSiteDrop = (groupId?: string) => {
    if (dialog?.kind !== "drop-site") return;
    const current = dataRef.current;
    if (
      !current?.categories.some((item) => item.id === dialog.categoryId) ||
      (groupId &&
        !current.groups.some(
          (item) =>
            item.id === groupId && item.categoryId === dialog.categoryId,
        ))
    ) {
      notify("目标分类或分组已变化，请取消后重新拖动。", true);
      return;
    }
    const destination: Group = {
      id: groupId || createId("group"),
      categoryId: dialog.categoryId,
      name: "常用网站",
      createdAt: new Date().toISOString(),
    };
    const base = groupId
      ? current
      : { ...current, groups: [...current.groups, destination] };
    if (
      moveNavigation(
        { kind: "site", id: dialog.siteId },
        { kind: "group", id: destination.id },
        base,
      )
    )
      setDialog(null);
  };

  if (loading)
    return (
      <div className="loading-screen">
        <BrandMark />
        <Loader2 className="spinner" size={25} />
        <p>正在打开你的导航…</p>
      </div>
    );
  if (loadError || !data)
    return (
      <div className="loading-screen">
        <div className="load-error">
          <AlertCircle size={34} />
          <h1>暂时无法读取导航数据</h1>
          <p>原有数据未被默认内容覆盖。请检查数据文件或访问权限后重试。</p>
          <pre className="error-detail">{loadError}</pre>
          {recoverError && <p className="form-error">{recoverError}</p>}
          <div className="load-error-actions">
            <button
              className="primary-button"
              onClick={() => void initialize()}
              disabled={recovering}
            >
              <RefreshCw size={17} />
              重新加载
            </button>
            <button
              className="secondary-button"
              onClick={() => void recoverFromBackup()}
              disabled={recovering}
            >
              <Upload size={16} />
              {recovering ? "正在导入…" : "从 JSON 备份导入"}
            </button>
          </div>
          <p className="field-hint">
            原文件不会被覆盖；导入成功后即可继续使用。恢复说明见
            docs/NATIVE.md。
          </p>
        </div>
      </div>
    );

  const heading = isSearch
    ? "找到你需要的入口"
    : view === "favorites"
      ? "我的收藏"
      : view === "recent"
        ? "最近访问"
        : view === "all"
          ? "全部网站"
          : category?.name || "我的导航";
  const description = isSearch
    ? `在所有分类中搜索「${query.trim()}」`
    : view === "favorites"
      ? "那些值得反复打开的网站，都在这里。"
      : view === "recent"
        ? "继续刚才的探索，找回最近打开的网站。"
        : view === "all"
          ? "每一个收好的入口，都触手可及。"
          : "少一点寻找，多一点专注。把常用的网站，放在手边。";
  const sectionTitle = isSearch
    ? "搜索结果"
    : view === "category"
      ? group?.name || "还没有分组"
      : view === "recent"
        ? "按最近打开排序"
        : view === "favorites"
          ? "你的精选收藏"
          : "所有分类与分组";
  const visibleCategoryCount = new Set(
    visibleSites
      .map((site) => groupById.get(site.groupId)?.categoryId)
      .filter(Boolean),
  ).size;
  const groupTabPanelId =
    view === "category" && !isSearch && group
      ? `group-tab-${group.id}`
      : undefined;
  const locationOf = (site: Website) => {
    const groupItem = groupById.get(site.groupId);
    const category = groupItem
      ? categoryById.get(groupItem.categoryId)
      : undefined;
    return category && groupItem ? `${category.name} / ${groupItem.name}` : "";
  };
  return (
    <div className="app-root" data-theme={theme}>
      <TitleBar />
      <div
        className="app-shell"
        data-theme={theme}
        data-density={data.settings.density}
      >
        {mobileOpen && (
          <div
            className="mobile-backdrop"
            onClick={() => setMobileOpen(false)}
          />
        )}
        <aside
          id="sidebar"
          ref={sidebarRef}
          className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}
          aria-label="分类导航"
          aria-hidden={isMobile && !mobileOpen ? true : undefined}
          inert={isMobile && !mobileOpen}
        >
          <nav className="quick-nav" aria-label="快捷访问">
            {(
              [
                {
                  key: "all",
                  label: "全部网站",
                  icon: LayoutGrid,
                  count: data.websites.length,
                },
                {
                  key: "favorites",
                  label: "我的收藏",
                  icon: Star,
                  count: favoriteCount,
                },
                {
                  key: "recent",
                  label: "最近访问",
                  icon: Clock3,
                  count: undefined,
                },
              ] as const
            ).map(({ key, label, icon: Icon, count }) => (
              <button
                className={`nav-item ${view === key && !isSearch ? "active" : ""}`}
                key={key}
                aria-current={view === key && !isSearch ? "page" : undefined}
                onClick={() => selectView(key)}
              >
                <Icon className="nav-icon" size={18} strokeWidth={1.8} />
                <span className="nav-label">{label}</span>
                {count !== undefined && (
                  <span className="nav-count">{count}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="nav-section-label">
            <span>我的分类</span>
            <button
              className="icon-button"
              onClick={() => setDialog({ kind: "category" })}
              aria-label="新建分类"
              title="新建分类"
            >
              <Plus size={16} />
            </button>
          </div>
          <nav className="sidebar-categories" aria-label="网站分类">
            {data.categories.map((item, index) => {
              const count = categoryCounts.get(item.id) || 0;
              return (
                <div key={item.id}>
                  <div
                    ref={
                      category?.id === item.id ? activeCategoryRef : undefined
                    }
                    className={`category-row ${view === "category" && category?.id === item.id && !isSearch ? "active" : ""} ${dropClass("category", item.id)}`}
                    draggable={!selecting}
                    onDragStart={(e) =>
                      startDrag(e, { kind: "category", id: item.id })
                    }
                    onDragEnd={endDrag}
                    onDragOver={(e) =>
                      dragOver(e, { kind: "category", id: item.id })
                    }
                    onDragLeave={leaveDrop}
                    onDrop={(e) =>
                      navigationDrop(e, { kind: "category", id: item.id })
                    }
                    title="拖动调整分类顺序；可接收网站或分组"
                  >
                    <button
                      className="category-button"
                      onClick={() => selectCategory(item.id)}
                    >
                      <span className="nav-icon" style={{ color: item.color }}>
                        <CategoryIcon name={item.icon} />
                      </span>
                      <span className="nav-label">{item.name}</span>
                      <span className="nav-count">{count}</span>
                    </button>
                    <div className="category-actions">
                      <ActionMenu
                        label={`${item.name} 分类操作`}
                        items={[
                          {
                            label: "编辑分类",
                            icon: Pencil,
                            onClick: () =>
                              setDialog({ kind: "category", category: item }),
                          },
                          {
                            label: "向上移动",
                            icon: ArrowUp,
                            onClick: () =>
                              moveInArray(
                                "categories",
                                item.id,
                                -1,
                                data.categories.map((c) => c.id),
                              ),
                            disabled: index === 0,
                          },
                          {
                            label: "向下移动",
                            icon: ArrowDown,
                            onClick: () =>
                              moveInArray(
                                "categories",
                                item.id,
                                1,
                                data.categories.map((c) => c.id),
                              ),
                            disabled: index === data.categories.length - 1,
                          },
                          {
                            label: "删除分类",
                            icon: Trash2,
                            onClick: () => deleteCategory(item),
                            danger: true,
                          },
                        ]}
                      />
                    </div>
                  </div>
                  {dragItem?.kind === "site" && dragDestination === item.id && (
                    <div
                      className="category-drop-groups"
                      role="group"
                      aria-label={`${item.name} 的目标分组`}
                    >
                      {data.groups
                        .filter((entry) => entry.categoryId === item.id)
                        .map((entry) => (
                          <div
                            key={entry.id}
                            className={`group-drop-target ${dropClass("group", entry.id)}`}
                            onDragOver={(e) =>
                              dragOver(e, { kind: "group", id: entry.id })
                            }
                            onDragLeave={leaveDrop}
                            onDrop={(e) =>
                              navigationDrop(e, { kind: "group", id: entry.id })
                            }
                          >
                            <FolderOpen size={14} />
                            <span>{entry.name}</span>
                          </div>
                        ))}
                      {!data.groups.some(
                        (entry) => entry.categoryId === item.id,
                      ) && (
                        <span className="drop-empty-hint">
                          放到分类上可新建分组并移入
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <button
              className="add-category"
              onClick={() => setDialog({ kind: "category" })}
            >
              <Plus size={17} />
              新建分类
            </button>
          </nav>
          <div className="sidebar-bottom">
            <div className="sidebar-tip">
              <div className="tip-mark">
                <BrandMark size={24} />
              </div>
              <strong>常用的，随手就到。</strong>
              <p>
                整理好每个入口，
                <br />
                留出时间做重要的事。
              </p>
            </div>
            <button className="sidebar-action" onClick={() => openSettings()}>
              <Settings2 size={18} />
              偏好设置<span className="version-badge">v{version}</span>
            </button>
            <button
              className={`storage-status ${saveStatus}`}
              onClick={() => {
                if (saveStatus === "error") persist(data);
                else openSettings("data");
              }}
              title={saveStatus === "error" ? "点击重试保存" : "查看数据与备份"}
            >
              <BrandMark size={16} />
              {saveStatus === "saving" ? (
                <Loader2 size={13} className="spinner" />
              ) : saveStatus === "error" ? (
                <AlertCircle size={13} />
              ) : null}
              <span>
                {saveStatus === "saving"
                  ? "正在保存…"
                  : saveStatus === "error"
                    ? "保存失败 · 点击重试"
                    : isDesktop()
                      ? "所有更改已保存到本机"
                      : "更改已保存 · 浏览器预览"}
              </span>
            </button>
            <ConfigSyncIndicator onClick={() => openSettings("sync")} />
          </div>
        </aside>
        <div className="workspace" inert={isMobile && mobileOpen}>
          <header className="topbar">
            <button
              ref={mobileMenuRef}
              className="icon-button mobile-menu"
              onClick={() => setMobileOpen(true)}
              aria-label="打开侧边导航"
              aria-controls="sidebar"
              aria-expanded={mobileOpen}
            >
              <Menu size={21} />
            </button>
            <div className="breadcrumb">
              <span className="breadcrumb-home">
                <BrandMark size={16} />
                我的导航
              </span>
              <ChevronRight className="breadcrumb-separator" size={14} />
              <span>{isSearch ? "搜索" : heading}</span>
            </div>
            <div className="search-box">
              <Search className="search-icon" size={18} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索网站、标签或描述…"
                aria-label="搜索所有网站"
              />
              {query ? (
                <button
                  className="search-clear"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  aria-label="清空搜索"
                >
                  <X size={15} />
                </button>
              ) : (
                <kbd>Ctrl / ⌘ K</kbd>
              )}
            </div>
            <button
              className="quick-open-trigger"
              onClick={() => setDialog({ kind: "quick-open" })}
              title="快速打开网站 (Ctrl / ⌘ P)"
              aria-label="快速打开网站"
            >
              <Search size={16} />
              <span>快速打开</span>
              <kbd>Ctrl / ⌘ P</kbd>
            </button>
            <div className="mobile-sync">
              <ConfigSyncIndicator onClick={() => openSettings("sync")} />
            </div>
            <button
              className="icon-button topbar-settings"
              onClick={() => openSettings()}
              title="数据与设置"
              aria-label="数据与设置"
            >
              <Settings2 size={18} />
            </button>
          </header>
          <main className="content">
            <div className="sr-only" role="status" aria-live="polite">
              {isSearch
                ? visibleSites.length
                  ? `找到 ${visibleSites.length} 个网站`
                  : "没有找到匹配的网站"
                : ""}
            </div>
            {saveStatus === "error" && (
              <div className="save-error-banner" role="alert">
                <AlertCircle size={19} />
                <div>
                  <strong>更改暂未保存到本机</strong>
                  <p>{saveError}</p>
                </div>
                <button
                  className="secondary-button"
                  onClick={() => persist(data)}
                >
                  重试保存
                </button>
                <button
                  className="secondary-button"
                  onClick={() => void doExport()}
                >
                  导出当前数据
                </button>
              </div>
            )}
            <section className="intro">
              <div>
                <span className="eyebrow">A LITTLE ORDER, A BETTER DAY</span>
                <h1 className="intro-heading">
                  {heading}
                  <span className="heading-dot">.</span>
                </h1>
                <p className="intro-description">{description}</p>
                <div className="intro-meta">
                  {view === "category" && !isSearch ? (
                    <>
                      <span>
                        <FolderOpen size={14} />
                        {groups.length} 个分组
                      </span>
                      <span className="meta-dot">·</span>
                      <span>
                        <Globe2 size={14} />
                        {categorySiteCount} 个网站
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        <Globe2 size={14} />
                        {visibleSites.length} 个网站
                      </span>
                      <span className="meta-dot">·</span>
                      <span>
                        {isSearch
                          ? "全局搜索"
                          : view === "all"
                            ? `${data.categories.length} 个分类`
                            : `${visibleCategoryCount} 个分类`}
                      </span>
                    </>
                  )}
                  <span className="local-badge">
                    <ShieldCheck size={13} />
                    本地收藏
                  </span>
                </div>
              </div>
              <button className="primary-button add-main" onClick={addWebsite}>
                <Plus size={18} />
                添加网站
              </button>
            </section>
            {view === "category" && !isSearch && (
              <div className="tabs-bar">
                <div className="group-tabs">
                  <div
                    className="sr-only"
                    role="tablist"
                    aria-label="当前分类的分组"
                    aria-owns={groups
                      .map((item) => `group-tab-${item.id}`)
                      .join(" ")}
                  />
                  {groups.map((item, index) => (
                    <div
                      key={item.id}
                      className={`group-tab ${group?.id === item.id ? "active" : ""} ${dropClass("group", item.id)}`}
                      draggable={!selecting}
                      onDragStart={(e) =>
                        startDrag(e, { kind: "group", id: item.id })
                      }
                      onDragEnd={endDrag}
                      onDragOver={(e) =>
                        dragOver(e, { kind: "group", id: item.id }, true)
                      }
                      onDragLeave={leaveDrop}
                      onDrop={(e) =>
                        navigationDrop(e, { kind: "group", id: item.id }, true)
                      }
                      title="拖动调整分组顺序，或拖到其他分类中转移；可接收网站"
                    >
                      <button
                        id={`group-tab-${item.id}`}
                        role="tab"
                        aria-selected={group?.id === item.id}
                        aria-controls="site-panel"
                        tabIndex={group?.id === item.id ? 0 : -1}
                        onClick={() => setGroupId(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                            e.preventDefault();
                            const next =
                              groups[
                                (index +
                                  (e.key === "ArrowRight" ? 1 : -1) +
                                  groups.length) %
                                  groups.length
                              ];
                            setGroupId(next.id);
                            const tabs = e.currentTarget
                              .closest(".group-tabs")
                              ?.querySelectorAll<HTMLButtonElement>(
                                '[role="tab"]',
                              );
                            tabs?.[
                              (index +
                                (e.key === "ArrowRight" ? 1 : -1) +
                                groups.length) %
                                groups.length
                            ]?.focus();
                          }
                        }}
                      >
                        {item.name}
                        <span className="tab-count">
                          {groupCounts.get(item.id) || 0}
                        </span>
                      </button>
                      <span className="tab-action">
                        <ActionMenu
                          label={`${item.name} 分组操作`}
                          items={[
                            {
                              label: "编辑 / 移动分组",
                              icon: Pencil,
                              onClick: () =>
                                setDialog({ kind: "group", group: item }),
                            },
                            {
                              label: "向左移动",
                              icon: ArrowLeft,
                              onClick: () =>
                                moveInArray(
                                  "groups",
                                  item.id,
                                  -1,
                                  groups.map((g) => g.id),
                                ),
                              disabled: index === 0,
                            },
                            {
                              label: "向右移动",
                              icon: ArrowRight,
                              onClick: () =>
                                moveInArray(
                                  "groups",
                                  item.id,
                                  1,
                                  groups.map((g) => g.id),
                                ),
                              disabled: index === groups.length - 1,
                            },
                            {
                              label: "删除分组",
                              icon: Trash2,
                              onClick: () => deleteGroup(item),
                              danger: true,
                            },
                          ]}
                        />
                      </span>
                    </div>
                  ))}
                </div>
                <button
                  className="add-group"
                  onClick={() =>
                    setDialog(
                      data.categories.length
                        ? { kind: "group" }
                        : { kind: "category" },
                    )
                  }
                  title="新建分组"
                >
                  <Plus size={16} />
                  <span>新建分组</span>
                </button>
              </div>
            )}
            <div
              className="site-panel"
              id="site-panel"
              role={groupTabPanelId ? "tabpanel" : undefined}
              aria-labelledby={groupTabPanelId}
            >
              <div className="view-toolbar">
                <div className="section-heading">
                  <span
                    className="section-indicator"
                    style={
                      {
                        backgroundColor: category?.color || "#16755b",
                      } as CSSProperties
                    }
                  />
                  <h2>{sectionTitle}</h2>
                  <span className="section-count">{visibleSites.length}</span>
                </div>
                <div className="toolbar-actions">
                  <button
                    className="secondary-button"
                    onClick={() => {
                      siteSelection.clear();
                      setSelecting(!selecting);
                    }}
                  >
                    {selecting ? "退出选择" : "批量选择"}
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => {
                      siteSelection.clear();
                      setSelecting(false);
                      setDialog({ kind: "batch" });
                    }}
                  >
                    批量管理
                  </button>
                  {!selecting && (
                    <span className="drag-hint">
                      {dragItem?.kind === "group"
                        ? "拖到左侧分类可转移分组"
                        : canReorder
                          ? "拖动排序，拖到分类或分组可转移"
                          : "拖到分类或分组可转移网站"}
                    </span>
                  )}
                  <select
                    className="sort-select"
                    aria-label="网站排序方式"
                    value={effectiveSort}
                    disabled={view === "recent"}
                    onChange={(e) => setSort(e.target.value as Sort)}
                  >
                    <option value="manual">
                      {canReorder ? "手动排序" : "默认顺序"}
                    </option>
                    <option value="name">名称 A–Z</option>
                    <option value="visited">最近访问</option>
                  </select>
                  <div className="view-switch">
                    <button
                      className={data.settings.view === "grid" ? "active" : ""}
                      aria-label="卡片视图"
                      aria-pressed={data.settings.view === "grid"}
                      onClick={() =>
                        commit((d) => ({
                          ...d,
                          settings: { ...d.settings, view: "grid" },
                        }))
                      }
                    >
                      <Grid2X2 size={17} />
                    </button>
                    <button
                      className={data.settings.view === "list" ? "active" : ""}
                      aria-label="列表视图"
                      aria-pressed={data.settings.view === "list"}
                      onClick={() =>
                        commit((d) => ({
                          ...d,
                          settings: { ...d.settings, view: "list" },
                        }))
                      }
                    >
                      <List size={18} />
                    </button>
                  </div>
                </div>
              </div>
              {selecting && (
                <SelectionToolbar
                  count={siteSelection.selected.length}
                  total={visibleSites.length}
                  onToggleAll={siteSelection.toggleAll}
                  onDelete={() =>
                    confirmSelection(
                      { websites: siteSelection.selected },
                      `删除所选 ${siteSelection.selected.length} 个网站？`,
                      siteSelection.clear,
                    )
                  }
                />
              )}
              {visibleSites.length > 0 ? (
                <div
                  className={
                    data.settings.view === "grid" ? "site-grid" : "site-list"
                  }
                >
                  {shownSites.map((site, index) => (
                    <WebsiteCard
                      key={site.id}
                      site={site}
                      selecting={selecting}
                      selected={siteSelection.selectedIds.has(site.id)}
                      onSelect={() => siteSelection.toggle(site.id)}
                      location={
                        view !== "category" || isSearch
                          ? locationOf(site)
                          : undefined
                      }
                      onOpen={() => void openSite(site)}
                      onEdit={() => setDialog({ kind: "website", site })}
                      onDelete={() => deleteWebsite(site)}
                      onFavorite={() => {
                        const leavesFavorites =
                          view === "favorites" && !isSearch && site.favorite;
                        const index = visibleSites.findIndex(
                          (s) => s.id === site.id,
                        );
                        if (
                          commit(
                            (d) => ({
                              ...d,
                              websites: d.websites.map((s) =>
                                s.id === site.id
                                  ? {
                                      ...s,
                                      favorite: !s.favorite,
                                      updatedAt: new Date().toISOString(),
                                    }
                                  : s,
                              ),
                            }),
                            site.favorite ? "已取消收藏" : "已加入我的收藏",
                          ) &&
                          leavesFavorites
                        )
                          focusAfterRemoval(index);
                      }}
                      onCopy={() => void copyUrl(site.url)}
                      onMove={(direction) =>
                        moveInArray(
                          "websites",
                          site.id,
                          direction,
                          shownSites.map((s) => s.id),
                        )
                      }
                      moveBefore={canReorder && index > 0}
                      moveAfter={canReorder && index < shownSites.length - 1}
                      canDrag={!selecting}
                      canReorder={canReorder}
                      draggingId={dragItem?.kind === "site" ? dragItem.id : ""}
                      horizontal={data.settings.view === "grid"}
                      onDragStart={(e) =>
                        startDrag(e, { kind: "site", id: site.id })
                      }
                      onDragEnd={endDrag}
                      onDrop={(id, edge) => {
                        if (canReorder)
                          moveNavigation(
                            { kind: "site", id },
                            { kind: "site", id: site.id, edge },
                          );
                      }}
                    />
                  ))}
                  {view === "category" && !isSearch && (
                    <button className="add-site-card" onClick={addWebsite}>
                      <span>
                        <Plus size={23} />
                      </span>
                      <strong>添加一个新网站</strong>
                      <small>让好用的网站不再走丢</small>
                    </button>
                  )}
                  {visibleSites.length > shownSites.length && (
                    <button
                      className="load-more"
                      onClick={() => setSearchLimit((value) => value + 120)}
                    >
                      显示更多
                      <span>
                        还有 {visibleSites.length - shownSites.length} 个
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="empty-state">
                  <span className="empty-icon">
                    {isSearch ? (
                      <Search size={29} />
                    ) : view === "favorites" ? (
                      <Star size={29} />
                    ) : view === "recent" ? (
                      <Clock3 size={29} />
                    ) : (
                      <FolderOpen size={29} />
                    )}
                  </span>
                  <h3 className="empty-title">
                    {isSearch
                      ? "暂时没有找到相关网站"
                      : view === "favorites"
                        ? "把喜欢的网站收藏到这里"
                        : view === "recent"
                          ? "还没有访问记录"
                          : !category
                            ? "从第一个分类开始"
                            : !group
                              ? "为这个分类添加一个分组"
                              : "这里，等一个好网站"}
                  </h3>
                  <p className="empty-description">
                    {isSearch
                      ? "试试网站名称、域名、标签、分组或分类，也可以换个关键词。"
                      : view === "favorites"
                        ? "点击网站卡片上的星标，下次就能快速找到。"
                        : view === "recent"
                          ? "从导航中打开网站后，访问记录会显示在这里。"
                          : !category
                            ? "先创建一个分类，再添加分组和网站。"
                            : !group
                              ? "这个分类还没有分组，先添加一个分组吧。"
                              : "分类和分组都已备好，把常用的链接收进来吧。"}
                  </p>
                  {isSearch ? (
                    <button
                      className="secondary-button"
                      onClick={() => {
                        setQuery("");
                        searchRef.current?.focus();
                      }}
                    >
                      清空搜索
                    </button>
                  ) : view === "favorites" || view === "recent" ? (
                    <button
                      className="secondary-button"
                      onClick={() => selectView("all")}
                    >
                      浏览全部网站
                    </button>
                  ) : (
                    <button className="primary-button" onClick={addWebsite}>
                      <Plus size={17} />
                      {!category
                        ? "新建分类"
                        : !group
                          ? "新建分组"
                          : "添加第一个网站"}
                    </button>
                  )}
                </div>
              )}
            </div>
            <footer className="page-footer">
              <span>
                <HardDrive size={13} />
                你的导航，只属于你。
              </span>
              <span className="footer-shortcut">
                <kbd>Ctrl / ⌘ P</kbd>快速打开<span>·</span>
                <kbd>Ctrl / ⌘ K</kbd>搜索
              </span>
              <span className="footer-total">
                共收纳 {data.websites.length} 个网站
              </span>
            </footer>
          </main>
        </div>
        {dialog?.kind === "quick-open" && (
          <QuickOpen
            data={data}
            onOpen={openSite}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "batch" && (
          <BatchManagement
            data={data}
            getData={() => dataRef.current!}
            onDelete={deleteSelection}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "website" && (
          <WebsiteEditor
            key={dialog.site?.id || "new-site"}
            data={data}
            site={dialog.site}
            initialGroupId={
              view === "category" && !isSearch ? group?.id : undefined
            }
            onClose={() => setDialog(null)}
            onSave={saveWebsite}
          />
        )}
        {dialog?.kind === "drop-site" && (
          <Modal
            title="移动网站"
            subtitle={`选择「${data.categories.find((item) => item.id === dialog.categoryId)?.name || "目标分类"}」中的目标分组。`}
            onClose={() => setDialog(null)}
            footer={
              <button
                className="secondary-button"
                onClick={() => setDialog(null)}
              >
                取消
              </button>
            }
          >
            <div className="drop-destinations">
              {data.groups
                .filter((item) => item.categoryId === dialog.categoryId)
                .map((item) => (
                  <button
                    key={item.id}
                    className="secondary-button"
                    aria-label={`移动到 ${item.name}`}
                    onClick={() => finishSiteDrop(item.id)}
                  >
                    <FolderOpen size={18} />
                    <span>{item.name}</span>
                    <ChevronRight size={16} />
                  </button>
                ))}
              {!data.groups.some(
                (item) => item.categoryId === dialog.categoryId,
              ) && (
                <button
                  className="primary-button"
                  onClick={() => finishSiteDrop()}
                >
                  <Plus size={18} />
                  新建常用网站分组并移入
                </button>
              )}
            </div>
          </Modal>
        )}
        {dialog?.kind === "category" && (
          <CategoryEditor
            key={dialog.category?.id || "new-category"}
            data={data}
            category={dialog.category}
            onClose={() => setDialog(null)}
            onSave={saveCategory}
          />
        )}
        {dialog?.kind === "group" && (
          <GroupEditor
            key={dialog.group?.id || "new-group"}
            data={data}
            group={dialog.group}
            initialCategoryId={category?.id}
            onClose={() => setDialog(null)}
            onSave={saveGroup}
          />
        )}
        {dialog?.kind === "settings" && (
          <Settings
            data={data}
            onChange={(settings) => commit((d) => ({ ...d, settings }))}
            onClose={() => setDialog(null)}
            onExport={() => void doExport()}
            onImport={() => void doImport()}
            busy={busy}
            returnFocus={settingsReturnFocus.current}
            initialSection={dialog.section}
          />
        )}
        {dialog?.kind === "confirm" && (
          <Modal
            title={dialog.title}
            subtitle="请确认要删除的内容。"
            describedBy="confirm-description"
            onClose={() => setDialog(null)}
            footer={
              <>
                <button
                  className="secondary-button"
                  data-autofocus
                  onClick={() => setDialog(null)}
                >
                  取消
                </button>
                <button
                  className="danger-button"
                  onClick={() => {
                    if (dialog.action() !== false) setDialog(null);
                  }}
                >
                  <Trash2 size={16} />
                  {dialog.button || "确认删除"}
                </button>
              </>
            }
          >
            <div className="danger-note">
              <AlertCircle size={22} />
              <p id="confirm-description">{dialog.description}</p>
            </div>
          </Modal>
        )}
        {dialog?.kind === "import" && (
          <Modal
            title="导入导航备份"
            subtitle="文件已通过校验，选择如何放入你的导航。"
            onClose={() => setDialog({ kind: "settings" })}
            footer={
              <>
                <button
                  className="secondary-button"
                  onClick={() => setDialog({ kind: "settings" })}
                >
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={importMode === "replace" && !replaceConfirmed}
                  onClick={async () => {
                    if (
                      await commitAndWait(
                        (d) =>
                          importMode === "merge"
                            ? mergeAppData(d, dialog.incoming)
                            : dialog.incoming,
                        importMode === "merge"
                          ? "备份已合并到导航"
                          : "已用备份替换导航",
                      )
                    ) {
                      setDialog(null);
                      setQuery("");
                      setView("all");
                    }
                  }}
                >
                  <Upload size={16} />
                  确认导入
                </button>
              </>
            }
          >
            <div className="import-preview">
              <CheckCircle2 size={24} />
              <div>
                <strong>可用的我的导航备份</strong>
                <p>
                  {dialog.incoming.categories.length} 个分类 ·{" "}
                  {dialog.incoming.groups.length} 个分组 ·{" "}
                  {dialog.incoming.websites.length} 个网站
                </p>
              </div>
            </div>
            <div
              className="import-options"
              role="radiogroup"
              aria-label="导入方式"
            >
              <button
                role="radio"
                aria-checked={importMode === "merge"}
                className={`import-option ${importMode === "merge" ? "selected" : ""}`}
                onClick={() => setImportMode("merge")}
              >
                <span className="radio-dot" />
                <div>
                  <strong>
                    合并到当前导航 <small>推荐</small>
                  </strong>
                  <p>追加备份中的分类和网站，保留当前内容与偏好设置。</p>
                </div>
              </button>
              <button
                role="radio"
                aria-checked={importMode === "replace"}
                className={`import-option ${importMode === "replace" ? "selected" : ""}`}
                onClick={() => setImportMode("replace")}
              >
                <span className="radio-dot" />
                <div>
                  <strong>替换全部数据</strong>
                  <p>用备份完整替换当前分类、分组、网站和偏好设置。</p>
                </div>
              </button>
            </div>
            {importMode === "replace" && (
              <div className="warning-note">
                <p>替换后无法直接撤销，建议先导出当前数据。</p>
                <button
                  className="text-button"
                  onClick={() => void doExport()}
                  disabled={busy}
                >
                  <Download size={15} />
                  先导出当前备份
                </button>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={replaceConfirmed}
                    onChange={(e) => setReplaceConfirmed(e.target.checked)}
                  />
                  我确认用备份替换当前全部数据
                </label>
              </div>
            )}
          </Modal>
        )}
        {notice && (
          <div
            className={`toast ${notice.error ? "error" : ""} ${dialog ? "with-dialog" : ""}`}
            role={notice.error ? "alert" : "status"}
          >
            {notice.error ? <AlertCircle size={18} /> : <Check size={18} />}
            <span className="toast-message">{notice.message}</span>
            <button
              className="toast-action"
              onClick={() => setNotice(null)}
              aria-label="关闭提示"
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
