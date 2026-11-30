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
import { useEffect, useState, type DragEvent } from "react";
import type { Website } from "../lib/model";
import { dropEdge, type DropEdge } from "../lib/drag";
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
  canReorder,
  draggingId,
  horizontal,
  onDragStart,
  onDragEnd,
  onDrop,
  selecting = false,
  selected = false,
  onSelect,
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
  canReorder: boolean;
  draggingId: string;
  horizontal: boolean;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onDrop: (id: string, edge: DropEdge) => void;
  selecting?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const [over, setOver] = useState<DropEdge | null>(null);
  useEffect(() => setOver(null), [draggingId]);
  let host = site.url;
  try {
    host = new URL(site.url).host;
  } catch {
    /* validated on load */
  }
  const drop = (e: DragEvent) => {
    setOver(null);
    if (!canReorder || selecting) return;
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer.getData("text/linknest-site");
    if (id && id !== site.id)
      onDrop(
        id,
        dropEdge(
          e.currentTarget as HTMLElement,
          e.clientX,
          e.clientY,
          horizontal,
        ),
      );
    onDragEnd();
  };
  return (
    <article
      className={`site-card ${over ? `drag-over drop-${over}` : ""} ${selected ? "selected" : ""}`}
      draggable={canDrag && !selecting}
      onDragStart={(e) => {
        if (canDrag && !selecting) {
          onDragStart(e);
        } else e.preventDefault();
      }}
      onDragEnd={() => {
        setOver(null);
        onDragEnd();
      }}
      onDragOver={(e) => {
        if (
          canReorder &&
          draggingId !== site.id &&
          !selecting &&
          e.dataTransfer.types.includes("text/linknest-site")
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setOver(dropEdge(e.currentTarget, e.clientX, e.clientY, horizontal));
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setOver(null);
      }}
      onDrop={drop}
    >
      <button
        className="site-main"
        onClick={selecting ? onSelect : onOpen}
        aria-label={`${selecting ? "选择" : "打开"} ${site.title}`}
        aria-pressed={selecting ? selected : undefined}
        title={selecting ? "选择此网站" : `使用默认浏览器打开 ${site.url}`}
      >
        <div className="site-top">
          <WebsiteLogo icon={site.icon} title={site.title} color={site.color} />
          <div className="site-identity">
            <h3 className="site-title">{site.title}</h3>
            <span className="site-domain">{host}</span>
          </div>
          {!selecting && <ArrowUpRight className="site-open-arrow" size={17} />}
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
        {selecting ? (
          <label className="site-selection">
            <input
              type="checkbox"
              checked={selected}
              onChange={onSelect}
              aria-label={`选择 ${site.title}`}
            />
          </label>
        ) : (
          <>
            {canDrag && (
              <span
                className="card-drag-grip"
                title={
                  canReorder
                    ? "拖动排序，或拖到分类、分组中转移"
                    : "拖到分类或分组中转移"
                }
              >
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
          </>
        )}
      </div>
    </article>
  );
}
