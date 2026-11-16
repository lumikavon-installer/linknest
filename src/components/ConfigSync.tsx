import { RefreshCw, RotateCcw, Cloud, Loader2 } from "lucide-react";
import { syncProblem, syncSummary, useConfigSync } from "../lib/configSync";

function timeLabel(value: string | null | undefined) {
  if (!value) return "尚未同步";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间暂不可用" : date.toLocaleString();
}

export function ConfigSync() {
  const sync = useConfigSync();
  const { status, busy, error, desktop, run } = sync;
  const connected =
    !!status?.manager_running && !status.connection_error && status.registered;
  const changing = busy || !!status?.running;
  const problem = error || syncProblem(status);
  return (
    <section className="config-sync" aria-label="偏好同步">
      <div className="sync-heading">
        <Cloud size={22} />
        <div>
          <h3>跨设备偏好同步</h3>
          <p>通过 AI Config Manager 同步你的使用习惯。</p>
        </div>
      </div>
      {!desktop ? (
        <p className="sync-explanation">
          浏览器预览不连接同步管理器。请在桌面版中启用偏好同步。
        </p>
      ) : (
        <>
          <p className="sync-overview" role="status">
            {status?.running && <Loader2 size={16} className="spinner" />}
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
              <dt>应用注册</dt>
              <dd>{status?.registered ? "已注册" : "尚未注册"}</dd>
            </div>
            <div>
              <dt>管理器自动计划</dt>
              <dd>{status?.manager_auto_sync ? "已开启" : "未开启"}</dd>
            </div>
            <div>
              <dt>最后同步</dt>
              <dd>{timeLabel(status?.last_synced_at)}</dd>
            </div>
          </dl>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>启用同步</strong>
              <span>允许管理器读取和更新下列偏好。</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="启用同步"
              aria-checked={!!status?.enabled}
              className={`switch ${status?.enabled ? "active" : ""}`}
              disabled={changing || !connected}
              onClick={() => void run("enable", !status?.enabled)}
            >
              <span />
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-text">
              <strong>自动同步</strong>
              <span>
                {status?.auto_sync && !status.manager_auto_sync
                  ? "应用已允许自动同步；请在管理器中开启自动计划。"
                  : "管理器执行自动计划时，同步此应用的偏好。"}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="自动同步"
              aria-checked={!!status?.auto_sync}
              className={`switch ${status?.auto_sync ? "active" : ""}`}
              disabled={changing || !connected || !status?.enabled}
              onClick={() => void run("auto", !status?.auto_sync)}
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
              disabled={changing || !connected || !status?.enabled}
              onClick={() => void run("run")}
            >
              <Cloud size={16} />
              {status?.running ? "正在同步…" : "立即同步"}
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
          {status?.checked_at && (
            <p className="field-hint">
              状态检查：{timeLabel(status.checked_at)}
            </p>
          )}
        </>
      )}
      <div className="sync-scope">
        <strong>同步范围</strong>
        <p>
          主题、默认视图、卡片密度、删除确认、静默启动、关闭时最小化到托盘。
        </p>
        <p>
          导航中的分类、分组和网站不参与同步；本机的开机自启动和全局快捷键也不会同步。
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
      title="查看偏好同步"
      aria-label={`偏好同步：${syncSummary(sync)}`}
    >
      <Cloud size={14} />
      <span>{syncSummary(sync)}</span>
    </button>
  );
}
