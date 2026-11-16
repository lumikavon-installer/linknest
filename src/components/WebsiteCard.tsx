import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Copy,
  GripVertical,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import { useState, type DragEvent } from "react";
import type { Website } from "../lib/model";
import { WebsiteLogo } from "./Icons";
import { ActionMenu } from "./Modal";
export function WebsiteCard({
  site,
  location,
  onOpen,
  onEdit,
  onDelete,
  onFavorite,
  onCopy,
  onMove,
  moveBefore,
  moveAfter,
  canDrag,
  onDrop,
}: {
  site: Website;
  location?: string;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onFavorite: () => void;
  onCopy: () => void;
  onMove: (direction: -1 | 1) => void;
  moveBefore: boolean;
  moveAfter: boolean;
  canDrag: boolean;
  onDrop: (id: string) => void;
}) {
  const [over, setOver] = useState(false);
  let host = site.url;
  try {
    host = new URL(site.url).host;
  } catch {
    /* validated on load */
  }
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const id = e.dataTransfer.getData("text/linknest-site");
    if (id && id !== site.id) onDrop(id);
  };
  return (
    <article
      className={`site-card ${over ? "drag-over" : ""}`}
      draggable={canDrag}
      onDragStart={(e) => {
        if (canDrag) {
          e.dataTransfer.setData("text/linknest-site", site.id);
          e.dataTransfer.effectAllowed = "move";
        }
      }}
      onDragOver={(e) => {
        if (canDrag && e.dataTransfer.types.includes("text/linknest-site")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <button
        className="site-main"
        onClick={onOpen}
        aria-label={`打开 ${site.title}`}
        title={`使用默认浏览器打开 ${site.url}`}
      >
        <div className="site-top">
          <WebsiteLogo icon={site.icon} title={site.title} color={site.color} />
          <div className="site-identity">
            <h3 className="site-title">{site.title}</h3>
            <span className="site-domain">{host}</span>
          </div>
          <ArrowUpRight className="site-open-arrow" size={17} />
        </div>
        <p className="site-description">
          {site.description || "为这个网站添加一句描述。"}
        </p>
        <div className="site-bottom">
          <div className="site-tags">
            {location ? (
              <span className="location-label" title={location}>
                {location}
              </span>
            ) : (
              site.tags.slice(0, 2).map((tag) => (
                <span className="tag" key={tag}>
                  {tag}
                </span>
              ))
            )}
            {!location && !site.tags.length && (
              <span className="tag">网站</span>
            )}
          </div>
        </div>
      </button>
      <div className="site-actions">
        {canDrag && (
          <span className="card-drag-grip" title="拖拽调整顺序">
            <GripVertical size={14} />
          </span>
        )}
        <button
          className={`site-action favorite ${site.favorite ? "is-favorite" : ""}`}
          onClick={onFavorite}
          aria-label={
            site.favorite ? `取消收藏 ${site.title}` : `收藏 ${site.title}`
          }
          title={site.favorite ? "取消收藏" : "加入收藏"}
        >
          <Star size={16} fill={site.favorite ? "currentColor" : "none"} />
        </button>
        <ActionMenu
          label={`${site.title} 的更多操作`}
          items={[
            { label: "编辑 / 移动网站", icon: Pencil, onClick: onEdit },
            { label: "复制网址", icon: Copy, onClick: onCopy },
            {
              label: "向前移动",
              icon: ArrowUp,
              onClick: () => onMove(-1),
              disabled: !moveBefore,
            },
            {
              label: "向后移动",
              icon: ArrowDown,
              onClick: () => onMove(1),
              disabled: !moveAfter,
            },
            {
              label: "删除网站",
              icon: Trash2,
              onClick: onDelete,
              danger: true,
            },
          ]}
        />
      </div>
    </article>
  );
}
