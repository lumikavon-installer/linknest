import { useCallback, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Link2, Maximize2, Minimize2, Minus, Terminal, X } from "lucide-react";
import { isDesktop, isDevBuild, toggleDevtools } from "../lib/platform";

/**
 * Frameless-window title bar. The native decorations are disabled in
 * tauri.conf.json; the drag region is handled by Tauri's data attribute and
 * the buttons call the window API directly.
 */
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  const desktop = isDesktop();
  const devBuild = isDevBuild();
  const toggle = useCallback(async () => {
    setDevtoolsOpen(await toggleDevtools());
  }, []);
  useEffect(() => {
    if (!desktop) return;
    const win = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const sync = () => {
      void win.isMaximized().then((value) => {
        if (!disposed) setMaximized(value);
      });
    };
    sync();
    void win.onResized(sync).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [desktop]);
  if (!desktop) return null;
  const win = getCurrentWindow();
  const toggleMaximize = async () => {
    if (await win.isMaximized()) await win.unmaximize();
    else await win.maximize();
  };
  return (
    <div
      className="titlebar"
      data-tauri-drag-region
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        void toggleMaximize();
      }}
    >
      <div className="titlebar-brand" data-tauri-drag-region>
        <span className="titlebar-mark">
          <Link2 size={14} />
        </span>
        <span className="titlebar-title">拾页 LinkNest</span>
        {devBuild && <span className="titlebar-dev">DEV</span>}
      </div>
      <div className="titlebar-drag" data-tauri-drag-region />
      <div className="window-controls">
        {devBuild && (
          <button
            type="button"
            className={`window-control devtools ${devtoolsOpen ? "active" : ""}`}
            onClick={() => void toggle().catch(() => undefined)}
            aria-label={devtoolsOpen ? "关闭开发者工具" : "打开开发者工具"}
            aria-pressed={devtoolsOpen}
            title="开发者工具"
          >
            <Terminal size={15} />
          </button>
        )}
        <button
          type="button"
          className="window-control"
          onClick={() => void win.minimize()}
          aria-label="最小化"
          title="最小化"
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          className="window-control"
          onClick={() => void toggleMaximize()}
          aria-label={maximized ? "还原窗口" : "最大化"}
          title={maximized ? "还原窗口" : "最大化"}
        >
          {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button
          type="button"
          className="window-control close"
          onClick={() => void win.close()}
          aria-label="关闭"
          title="关闭"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
