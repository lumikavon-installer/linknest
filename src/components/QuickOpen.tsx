import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { searchWebsites, type AppData, type Website } from "../lib/model";
import { Modal } from "./Modal";

export function QuickOpen({
  data,
  onOpen,
  onClose,
}: {
  data: AppData;
  onOpen: (site: Website) => Promise<boolean>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [opening, setOpening] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => searchWebsites(data, query), [data, query]);
  const results = matches.slice(0, 100);
  const active = Math.min(selected, Math.max(0, results.length - 1));
  const locations = useMemo(() => {
    const categories = new Map(
      data.categories.map((item) => [item.id, item.name]),
    );
    return new Map(
      data.groups.map((item) => [
        item.id,
        `${categories.get(item.categoryId) || ""} / ${item.name}`,
      ]),
    );
  }, [data.categories, data.groups]);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [active, query]);
  async function open(site: Website) {
    if (opening) return;
    setOpening(true);
    if (await onOpen(site)) onClose();
    setOpening(false);
  }
  return (
    <Modal
      title="快速打开网站"
      subtitle="搜索所有分类中的标题、网址、标签和描述。"
      onClose={onClose}
      wide
    >
      <div className="quick-open-search">
        <Search size={20} />
        <input
          data-autofocus
          role="combobox"
          aria-label="快速搜索网站"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls="quick-open-results"
          aria-activedescendant={
            results[active] ? `quick-open-${results[active].id}` : undefined
          }
          placeholder="输入网站名称、网址、标签或描述…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (results.length)
                setSelected(
                  (active +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    results.length) %
                    results.length,
                );
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (results[active]) void open(results[active]);
            }
          }}
        />
        <kbd>Esc</kbd>
      </div>
      <div
        ref={list}
        id="quick-open-results"
        className="quick-open-results"
        role="listbox"
        aria-label="匹配的网站"
        aria-busy={opening}
      >
        {results.map((site, index) => (
          <button
            key={site.id}
            id={`quick-open-${site.id}`}
            role="option"
            aria-selected={active === index}
            tabIndex={-1}
            className="quick-open-result"
            disabled={opening}
            onMouseMove={() => setSelected(index)}
            onClick={() => void open(site)}
          >
            <span className="quick-open-result-content">
              <strong>{site.title}</strong>
              <span>{site.url}</span>
              <small>
                {locations.get(site.groupId)}
                {site.tags.length ? ` · ${site.tags.join(" / ")}` : ""}
              </small>
            </span>
            <ArrowUpRight size={18} />
          </button>
        ))}
      </div>
      {!results.length && (
        <p className="quick-open-empty" role="status">
          没有找到匹配的网站，试试其他关键词。
        </p>
      )}
      <div className="quick-open-hint">
        <span role="status">
          {matches.length > 100
            ? `找到 ${matches.length} 个网站，显示前 100 个；继续输入可缩小范围。`
            : `${matches.length} 个网站`}
        </span>
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 打开
        </span>
      </div>
    </Modal>
  );
}
