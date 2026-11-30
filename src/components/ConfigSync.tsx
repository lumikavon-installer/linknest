import { RefreshCw, RotateCcw, Cloud, Loader2 } from "lucide-react";
import {
  syncProblem,
  syncSummary,
  useConfigSync,
  type SyncItemStatus,
} from "../lib/configSync";

function timeLabel(value: string | null | undefined) {
  if (!value) return "尚未同步";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间暂不可用" : date.toLocaleString();
}

function SyncItem({
  name,
  description,
  item,
  disabled,
  onToggle,
}: {
  name: string;
  description: string;
  item: SyncItemStatus | undefined;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <section className="sync-item" aria-label={`${name}项目`}>
      <div className="settings-row">
        <div className="settings-row-text">
          <strong>{name}</strong>
          <span>{description}</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-label={name}
          aria-checked={!!item?.enabled}
          className={`switch ${item?.enabled ? "active" : ""}`}
          disabled={disabled || !item?.registered}
          onClick={onToggle}
        >
          <span />
        </button>
      </div>
      <dl className="sync-details">
        <div>
          <dt>项目状态</dt>
          <dd>
            {!item
              ? "尚未获取状态"
              : !item.registered
                ? "尚未注册"
                : item.running
                  ? "正在同步…"
                  : item.error_code
                    ? "上次同步失败"
                    : item.enabled
                      ? "已启用"
                      : "已关闭"}
          </dd>
        </div>
        <div>
          <dt>最后同步</dt>
          <dd>{timeLabel(item?.last_synced_at)}</dd>
        </div>
        <div>
          <dt>自动参与</dt>
          <dd>{item?.auto_sync ? "已开启" : "未开启"}</dd>
        </div>
      </dl>
    </section>
  );
}

export function ConfigSync() {
  const sync = useConfigSync();
  const { status, busy, error, desktop, run } = sync;
  const connected = !!status?.manager_running && !status.connection_error;
  const running = !!(status?.running || status?.navigation?.running);
  const changing = busy || running;
  const items = status
    ? [status, ...(status.navigation ? [status.navigation] : [])]
    : [];
  const anyEnabled = items.some((item) => item.registered && item.enabled);
  const auto = items.some((item) => item.registered && item.auto_sync);
  const partialAuto = auto && items.some((item) => item.registered && !item.auto_sync);
  const problem = error || syncProblem(status);
  return (
    <section className="config-sync" aria-label="数据同步">
      <div className="sync-heading">
        <Cloud size={22} />
        <div>
          <h3>跨设备数据同步</h3>
          <p>通过 AI Config Manager，独立选择要同步的两个项目。</p>
        </div>
      </div>
      {!desktop ? (
        <p className="sync-explanation">
          浏览器预览不连接同步管理器。请在桌面版中启用数据同步。
        </p>
      ) : (
        <>
          <p className="sync-overview" role="status">
            {running && <Loader2 size={16} className="spinner" />}
            {syncSummary(sync)}
          </p>
          <dl className="sync-details">
            <div>
              <dt>同步管理器</dt>
              <dd>
                {status
                  ? status.manager_running
                    ? "运行中"
                    : "未运行"
                  : "正在检查…"}
              </dd>
            </div>
            <div>
              <dt>管理器自动计划</dt>
              <dd>{status?.manager_auto_sync ? "已开启" : "未开启"}</dd>
            </div>
          </dl>
          <SyncItem
            name="偏好同步"
            description="主题、默认视图、卡片密度、删除确认、静默启动和关闭到托盘。"
            item={status || undefined}
            disabled={changing || !connected}
            onToggle={() => void run("enable", !status?.enabled)}
          />
          <SyncItem
            name="导航列表同步"
            description="分类、分组、网站、收藏、标签及排列顺序。"
            item={status?.navigation}
            disabled={changing || !connected}
            onToggle={() =>
              void run("navigation-enable", !status?.navigation?.enabled)
            }
          />
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>自动同步</strong>
              <span>
                {partialAuto
                  ? "部分项目已允许自动同步；关闭此开关会同时停止两个项目的自动参与。"
                  : auto && !status?.manager_auto_sync
                  ? "应用已允许自动同步；请在管理器中开启共享自动计划。"
                  : "两个项目共用此设置；管理器按自动计划同步已启用的项目。"}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="自动同步"
              aria-checked={auto}
              className={`switch ${auto ? "active" : ""}`}
              disabled={
                changing || !connected || !items.some((item) => item.registered)
              }
              onClick={() => void run("auto", !auto)}
            >
              <span />
            </button>
          </div>
          {problem && (
            <p className="sync-problem" role="alert">
              {problem}
            </p>
          )}
          <div className="data-actions sync-actions">
            <button
              className="primary-button"
              disabled={changing || !connected || !anyEnabled}
              onClick={() => void run("run")}
            >
              <Cloud size={16} />
              {running ? "正在同步…" : "立即同步"}
            </button>
            <button
              className="secondary-button"
              disabled={changing}
              onClick={() => void run("reconnect")}
            >
              <RotateCcw size={16} />
              重新连接
            </button>
            <button
              className="secondary-button"
              disabled={busy}
              onClick={() => void run("status")}
            >
              <RefreshCw size={16} className={busy ? "spinner" : ""} />
              刷新
            </button>
          </div>
          <p className="field-hint">立即同步会一次同步所有已启用项目。</p>
          {status?.checked_at && (
            <p className="field-hint">
              状态检查：{timeLabel(status.checked_at)}
            </p>
          )}
        </>
      )}
      <div className="sync-scope">
        <strong>同步范围与本机数据</strong>
        <p>
          偏好与导航列表是两个独立项目，可分别启用。导航列表包括分类、分组、网站、收藏、标签和顺序。
        </p>
        <p>
          开机自启动、全局快捷键和窗口位置留在本机。每个同步项目最多 1
          MiB，超出时不会截断内容。同步失败不影响本地使用，可随时导出备份。
        </p>
      </div>
    </section>
  );
}

export function ConfigSyncIndicator({ onClick }: { onClick: () => void }) {
  const sync = useConfigSync();
  return (
    <button
      className={`sync-indicator ${sync.desktop && (sync.error || syncProblem(sync.status)) ? "needs-attention" : ""}`}
      onClick={onClick}
      title="查看数据同步"
      aria-label={`数据同步：${syncSummary(sync)}`}
    >
      <Cloud size={14} />
      <span>{syncSummary(sync)}</span>
    </button>
  );
}
