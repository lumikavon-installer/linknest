import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Download,
  Upload,
  Sun,
  Moon,
  Monitor,
  Database,
  Check,
  ShieldCheck,
  FolderOpen,
  Palette,
  Power,
  Keyboard,
  Cloud,
  RotateCcw,
} from "lucide-react";
import type { AppData, AppSettings } from "../lib/model";
import { dataLocation, isDesktop } from "../lib/platform";
import {
  DEFAULT_TOGGLE_SHORTCUT,
  formatShortcutForDisplay,
  normalizeShortcut,
  parseShortcut,
  shortcutFromEvent,
} from "../lib/shortcut";
import { Modal } from "./Modal";
import { ConfigSync } from "./ConfigSync";
import { version } from "../../package.json";

export type SettingsSection =
  "appearance" | "startup" | "data" | "shortcuts" | "sync";

const SECTIONS: {
  key: SettingsSection;
  label: string;
  icon: typeof Palette;
}[] = [
  { key: "appearance", label: "外观与显示", icon: Palette },
  { key: "startup", label: "启动与托盘", icon: Power },
  { key: "data", label: "数据与备份", icon: Database },
  { key: "shortcuts", label: "快捷键", icon: Keyboard },
  { key: "sync", label: "数据同步", icon: Cloud },
];

export function Settings({
  data,
  onChange,
  onClose,
  onExport,
  onImport,
  busy,
  returnFocus,
  initialSection = "appearance",
}: {
  data: AppData;
  onChange: (settings: AppSettings) => void;
  onClose: () => void;
  onExport: () => void;
  onImport: () => void;
  busy: boolean;
  returnFocus?: HTMLElement | null;
  initialSection?: SettingsSection;
}) {
  const [location, setLocation] = useState("正在读取数据位置…");
  const [openSection, setOpenSection] =
    useState<SettingsSection>(initialSection);
  const tabs = useRef<HTMLDivElement>(null);
  const desktop = isDesktop();
  const sections = SECTIONS;
  useEffect(() => {
    dataLocation()
      .then(setLocation)
      .catch(() => setLocation("暂时无法读取数据位置"));
  }, []);
  const update = (patch: Partial<AppSettings>) =>
    onChange({ ...data.settings, ...patch });
  return (
    <Modal
      title="偏好设置"
      subtitle="把我的导航调整成你习惯的样子。"
      onClose={onClose}
      returnFocus={returnFocus}
      wide
      footer={
        <>
          <span className="settings-version">我的导航 LinkNest · v{version}</span>
          <button className="primary-button" onClick={onClose}>
            <Check size={16} />
            完成
          </button>
        </>
      }
    >
      <div className="settings-tabs">
        <div
          className="settings-tablist"
          role="tablist"
          aria-label="偏好设置面板"
          aria-orientation="horizontal"
          ref={tabs}
        >
          {sections.map(({ key, label, icon: Icon }, index) => (
            <button
              key={key}
              id={`settings-tab-${key}`}
              role="tab"
              aria-selected={openSection === key}
              aria-controls={`settings-panel-${key}`}
              tabIndex={openSection === key ? 0 : -1}
              data-autofocus={openSection === key || undefined}
              onClick={() => setOpenSection(key)}
              onKeyDown={(event) => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? sections.length - 1
                      : (index +
                          (event.key === "ArrowRight" ? 1 : -1) +
                          sections.length) %
                        sections.length;
                setOpenSection(sections[next].key);
                const button =
                  tabs.current?.querySelectorAll<HTMLButtonElement>(
                    '[role="tab"]',
                  )[next];
                button?.focus();
                button?.scrollIntoView?.({
                  block: "nearest",
                  inline: "nearest",
                });
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        {sections.map(({ key, label, icon: Icon }) => {
          const open = openSection === key;
          return (
            <section
              className="settings-panel"
              id={`settings-panel-${key}`}
              role="tabpanel"
              aria-labelledby={`settings-tab-${key}`}
              hidden={!open}
              tabIndex={0}
              key={key}
            >
              {open && (
                <div className="settings-panel-body">
                  <h3 className="settings-title">
                    <Icon size={17} />
                    {label}
                  </h3>
                  {key === "sync" && <ConfigSync />}
                  {key === "appearance" && (
                    <>
                      <div className="settings-row">
                        <div className="settings-row-text">
                          <strong>外观主题</strong>
                          <span>也可以跟随系统自动切换。</span>
                        </div>
                        <div
                          className="segmented-control"
                          role="group"
                          aria-label="外观主题"
                        >
                          {(
                            [
                              { value: "light", label: "浅色", icon: Sun },
                              { value: "dark", label: "深色", icon: Moon },
                              { value: "system", label: "系统", icon: Monitor },
                            ] as const
                          ).map(
                            ({ value, label: themeLabel, icon: ThemeIcon }) => (
                              <button
                                key={value}
                                aria-pressed={data.settings.theme === value}
                                className={
                                  data.settings.theme === value ? "active" : ""
                                }
                                onClick={() => update({ theme: value })}
                              >
                                <ThemeIcon size={15} />
                                {themeLabel}
                              </button>
                            ),
                          )}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div className="settings-row-text">
                          <strong>卡片密度</strong>
                          <span>紧凑模式可在一屏内展示更多网站。</span>
                        </div>
                        <div
                          className="segmented-control"
                          role="group"
                          aria-label="卡片密度"
                        >
                          {(
                            [
                              { value: "comfortable", label: "舒适" },
                              { value: "compact", label: "紧凑" },
                            ] as const
                          ).map(({ value, label: densityLabel }) => (
                            <button
                              key={value}
                              aria-pressed={data.settings.density === value}
                              className={
                                data.settings.density === value ? "active" : ""
                              }
                              onClick={() => update({ density: value })}
                            >
                              {densityLabel}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="settings-row">
                        <div className="settings-row-text">
                          <strong>删除网站前确认</strong>
                          <span>批量删除、删除分类或分组、替换数据时始终确认。</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={data.settings.confirmBeforeDelete}
                          aria-label="删除网站前确认"
                          className={`switch ${data.settings.confirmBeforeDelete ? "active" : ""}`}
                          onClick={() =>
                            update({
                              confirmBeforeDelete:
                                !data.settings.confirmBeforeDelete,
                            })
                          }
                        >
                          <span />
                        </button>
                      </div>
                    </>
                  )}
                  {key === "startup" && (
                    <>
                      <SwitchRow
                        title="开机自启动"
                        description="登录 Windows 后自动启动我的导航。"
                        checked={data.settings.autoStart}
                        disabled={!desktop}
                        onChange={(checked) => update({ autoStart: checked })}
                      />
                      <SwitchRow
                        title="静默启动"
                        description="启动时不显示主窗口，只保留系统托盘图标。"
                        checked={data.settings.silentStart}
                        disabled={!desktop}
                        onChange={(checked) => update({ silentStart: checked })}
                      />
                      <SwitchRow
                        title="关闭时最小化到托盘"
                        description="点击窗口关闭按钮时隐藏到托盘，应用继续运行。"
                        checked={data.settings.closeToTray}
                        disabled={!desktop}
                        onChange={(checked) => update({ closeToTray: checked })}
                      />
                      <p className="field-hint">
                        托盘菜单可显示或隐藏主窗口，并彻底退出我的导航。
                        {!desktop &&
                          " 这些选项在浏览器预览中仅保存偏好，不会生效。"}
                      </p>
                    </>
                  )}
                  {key === "data" && (
                    <>
                      <div className="data-summary">
                        <span>
                          <strong>{data.categories.length}</strong> 个分类
                        </span>
                        <span>
                          <strong>{data.groups.length}</strong> 个分组
                        </span>
                        <span>
                          <strong>{data.websites.length}</strong> 个网站
                        </span>
                      </div>
                      <div className="data-actions">
                        <button
                          className="secondary-button"
                          onClick={onExport}
                          disabled={busy}
                        >
                          <Download size={16} />
                          导出 JSON 备份
                        </button>
                        <button
                          className="secondary-button"
                          onClick={onImport}
                          disabled={busy}
                        >
                          <Upload size={16} />
                          {busy ? "处理中…" : "从备份导入"}
                        </button>
                      </div>
                      <p className="field-hint">
                        导入时可以选择合并到当前导航，或替换全部数据。
                      </p>
                      <div className="storage-location">
                        <FolderOpen size={16} />
                        <div>
                          <strong>
                            {desktop ? "本机数据文件" : "浏览器预览数据"}
                          </strong>
                          <code>{location}</code>
                        </div>
                      </div>
                      <p className="privacy-note">
                        <ShieldCheck size={15} />
                        {desktop
                          ? "所有导航数据保存在本机，无需注册账号。"
                          : "预览数据保存在当前浏览器中，与桌面版相互独立。"}
                      </p>
                    </>
                  )}
                  {key === "shortcuts" && (
                    <>
                      <div className="settings-row">
                        <div className="settings-row-text">
                          <strong>显示 / 隐藏我的导航</strong>
                          <span>
                            全局快捷键，在其他应用里也能随时唤出或收起主窗口。
                          </span>
                        </div>
                      </div>
                      <ShortcutRecorder
                        value={data.settings.toggleShortcut}
                        onChange={(value) => update({ toggleShortcut: value })}
                      />
                      <p className="field-hint">
                        默认 {formatShortcutForDisplay(DEFAULT_TOGGLE_SHORTCUT)}
                        。{!desktop && " 浏览器预览中仅保存偏好，不会生效。"}
                      </p>
                      <div className="shortcut-table">
                        <div>
                          <span>快速搜索并打开网站</span>
                          <span>
                            <kbd>Ctrl / ⌘</kbd> <kbd>P</kbd>
                          </span>
                        </div>
                        <div>
                          <span>搜索所有网站</span>
                          <span>
                            <kbd>Ctrl / ⌘</kbd> <kbd>K</kbd>
                          </span>
                        </div>
                        <div>
                          <span>添加网站</span>
                          <span>
                            <kbd>Ctrl / ⌘</kbd> <kbd>N</kbd>
                          </span>
                        </div>
                        <div>
                          <span>关闭弹窗 / 清空搜索</span>
                          <kbd>Esc</kbd>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}

function SwitchRow({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        className={`switch ${checked ? "active" : ""}`}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </div>
  );
}

function ShortcutRecorder({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pausedRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const desktop = isDesktop();
  const setPaused = (paused: boolean, shortcut: string) => {
    if (!desktop) return Promise.resolve();
    return invoke("set_toggle_shortcut_paused", { paused, shortcut });
  };
  const finish = (next: string) => {
    setRecording(false);
    setHint("");
    if (!pausedRef.current) return;
    pausedRef.current = false;
    void setPaused(false, next).catch(() =>
      setHint("无法恢复全局快捷键，请重新设置或重启我的导航"),
    );
  };
  const start = () => {
    setHint("");
    pausedRef.current = true;
    setRecording(true);
    // The OS hotkey is paused so pressing the current chord cannot hide the
    // window while the recorder is listening.
    void setPaused(true, valueRef.current).catch(() =>
      setHint("无法暂停当前快捷键，切换后可能立即生效"),
    );
  };
  // Closing settings mid-recording must not leave the global hotkey paused.
  useEffect(() => {
    return () => {
      if (!pausedRef.current) return;
      pausedRef.current = false;
      void setPaused(false, valueRef.current).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        finish(valueRef.current);
        buttonRef.current?.focus();
        return;
      }
      const next = shortcutFromEvent(event);
      if (!next) {
        setHint("请再按一个字母、数字或功能键");
        return;
      }
      if (!parseShortcut(next)) {
        setHint("请同时按住 Ctrl、Alt、Shift 或 Meta 中的一个");
        return;
      }
      const normalized = normalizeShortcut(next);
      onChange(normalized);
      finish(normalized);
      buttonRef.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, onChange]);
  return (
    <div className="shortcut-recorder">
      <button
        type="button"
        ref={buttonRef}
        className={`shortcut-input ${recording ? "recording" : ""}`}
        aria-pressed={recording}
        onClick={() => {
          if (recording) finish(valueRef.current);
          else start();
        }}
      >
        {recording ? "请按下组合键…" : formatShortcutForDisplay(value)}
      </button>
      <button
        type="button"
        className="secondary-button shortcut-reset"
        onClick={() => {
          onChange(DEFAULT_TOGGLE_SHORTCUT);
          if (recording) finish(DEFAULT_TOGGLE_SHORTCUT);
        }}
        disabled={value === DEFAULT_TOGGLE_SHORTCUT}
      >
        <RotateCcw size={15} />
        恢复默认
      </button>
      {hint && (
        <p className="field-hint" role="alert">
          {hint}
        </p>
      )}
    </div>
  );
}
