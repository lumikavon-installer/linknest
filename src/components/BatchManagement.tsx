import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import type { AppData } from "../lib/model";
import { Modal } from "./Modal";

export type Selection = {
  categories?: string[];
  groups?: string[];
  websites?: string[];
};
export type DeletionPlan = {
  selection: Selection;
  categories: Set<string>;
  groups: Set<string>;
  websites: Set<string>;
  signature: string;
};

export function deletionPlan(
  data: AppData,
  selection: Selection,
): DeletionPlan {
  const selectedCategories = new Set(selection.categories);
  const selectedGroups = new Set(selection.groups);
  const selectedWebsites = new Set(selection.websites);
  const categories = new Set(
    data.categories
      .filter((item) => selectedCategories.has(item.id))
      .map((item) => item.id),
  );
  const groups = new Set(
    data.groups
      .filter(
        (item) =>
          categories.has(item.categoryId) || selectedGroups.has(item.id),
      )
      .map((item) => item.id),
  );
  const websites = new Set(
    data.websites
      .filter(
        (item) => groups.has(item.groupId) || selectedWebsites.has(item.id),
      )
      .map((item) => item.id),
  );
  return {
    selection,
    categories,
    groups,
    websites,
    signature: JSON.stringify(
      [categories, groups, websites].map((ids) => [...ids].sort()),
    ),
  };
}

export function deletePlanned(data: AppData, plan: DeletionPlan): AppData {
  return {
    ...data,
    categories: data.categories.filter((item) => !plan.categories.has(item.id)),
    groups: data.groups.filter((item) => !plan.groups.has(item.id)),
    websites: data.websites.filter((item) => !plan.websites.has(item.id)),
  };
}

export function deletionDescription(plan: DeletionPlan) {
  return `将删除 ${plan.categories.size} 个分类、${plan.groups.size} 个分组和 ${plan.websites.size} 个网站（包含所属内容）。此操作无法撤销。`;
}

// Scope changes clear selection; external deletions are pruned before rendering
// as well as from stored state, so an old or invisible ID cannot be acted on.
export function useScopedSelection(scope: string, ids: string[]) {
  const [snapshot, setSnapshot] = useState({ scope, ids: [] as string[] });
  const allowed = new Set(ids);
  const selected =
    snapshot.scope === scope
      ? snapshot.ids.filter((id) => allowed.has(id))
      : [];
  const selectedIds = new Set(selected);
  useEffect(() => {
    if (snapshot.scope !== scope || selected.length !== snapshot.ids.length)
      setSnapshot({ scope, ids: selected });
  }, [scope, snapshot, selected.length]);
  const select = (next: string[]) => setSnapshot({ scope, ids: next });
  return {
    selected,
    selectedIds,
    clear: () => select([]),
    toggle: (id: string) =>
      select(
        selectedIds.has(id)
          ? selected.filter((value) => value !== id)
          : [...selected, id],
      ),
    toggleAll: () => select(selected.length === ids.length ? [] : ids),
  };
}

export function SelectionToolbar({
  count,
  total,
  onToggleAll,
  onDelete,
}: {
  count: number;
  total: number;
  onToggleAll: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="selection-toolbar" aria-label="批量选择操作">
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={total > 0 && count === total}
          disabled={!total}
          ref={(input) => {
            if (input) input.indeterminate = count > 0 && count < total;
          }}
          onChange={onToggleAll}
        />
        {total > 0 && count === total ? "取消全选" : "全选当前结果"}（{total}）
      </label>
      <span role="status">已选 {count} 项</span>
      <button className="danger-button" disabled={!count} onClick={onDelete}>
        <Trash2 size={16} />
        删除所选
      </button>
    </div>
  );
}

const kinds = [
  { key: "categories", label: "分类" },
  { key: "groups", label: "分组" },
  { key: "websites", label: "网站" },
] as const;

export function BatchManagement({
  data,
  getData,
  onDelete,
  onClose,
}: {
  data: AppData;
  getData: () => AppData;
  onDelete: (plan: DeletionPlan) => boolean;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<(typeof kinds)[number]["key"]>("categories");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<DeletionPlan | null>(null);
  const [changed, setChanged] = useState(false);
  const categoryNames = new Map(
    data.categories.map((item) => [item.id, item.name]),
  );
  const groupNames = new Map(
    data.groups.map((item) => [
      item.id,
      `${categoryNames.get(item.categoryId)} / ${item.name}`,
    ]),
  );
  const rows =
    kind === "categories"
      ? data.categories.map((item) => ({
          id: item.id,
          name: item.name,
          detail: "包含所属分组和网站",
        }))
      : kind === "groups"
        ? data.groups.map((item) => ({
            id: item.id,
            name: item.name,
            detail: categoryNames.get(item.categoryId) || "",
          }))
        : data.websites.map((item) => ({
            id: item.id,
            name: item.title,
            detail: groupNames.get(item.groupId) || "",
          }));
  const term = query.trim().toLocaleLowerCase();
  const filtered = rows.filter((item) =>
    `${item.name} ${item.detail}`
      .toLocaleLowerCase()
      .includes(term),
  );
  const selection = useScopedSelection(
    JSON.stringify([kind, query]),
    filtered.map((item) => item.id),
  );
  return (
    <Modal
      key={pending ? "confirmation" : "selection"}
      title={pending ? "确认批量删除" : "批量管理"}
      subtitle={
        pending
          ? "请核对包含所属内容的删除数量。"
          : "选择分类、分组或网站，一次删除所选内容。"
      }
      wide
      onClose={pending ? () => setPending(null) : onClose}
      footer={
        pending ? (
          <>
            <button
              className="secondary-button"
              data-autofocus
              onClick={() => setPending(null)}
            >
              取消
            </button>
            <button
              className="danger-button"
              disabled={
                !pending.categories.size &&
                !pending.groups.size &&
                !pending.websites.size
              }
              onClick={() => {
                if (onDelete(pending)) {
                  setPending(null);
                  selection.clear();
                } else {
                  setPending(deletionPlan(getData(), pending.selection));
                  setChanged(true);
                }
              }}
            >
              确认删除
            </button>
          </>
        ) : (
          <button className="secondary-button" onClick={onClose}>
            完成
          </button>
        )
      }
    >
      {pending ? (
        <div className="danger-note">
          <div>
            {changed && (
              <p role="alert">导航内容已变化，请核对最新数量后重新确认。</p>
            )}
            <p>{deletionDescription(pending)}</p>
          </div>
        </div>
      ) : (
        <>
          <div
            className="segmented-control batch-kinds"
            role="group"
            aria-label="管理内容"
          >
            {kinds.map((item) => (
              <button
                key={item.key}
                aria-pressed={kind === item.key}
                className={kind === item.key ? "active" : ""}
                onClick={() => {
                  setKind(item.key);
                  setQuery("");
                }}
              >
                {item.label}（{data[item.key].length}）
              </button>
            ))}
          </div>
          <label className="batch-filter">
            筛选管理内容
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="按名称或所属位置筛选"
            />
          </label>
          <SelectionToolbar
            count={selection.selected.length}
            total={filtered.length}
            onToggleAll={selection.toggleAll}
            onDelete={() => {
              setPending(
                deletionPlan(getData(), { [kind]: selection.selected }),
              );
              setChanged(false);
            }}
          />
          <div className="batch-rows">
            {filtered.map((item) => (
              <label className="batch-row" key={item.id}>
                <input
                  type="checkbox"
                  checked={selection.selectedIds.has(item.id)}
                  onChange={() => selection.toggle(item.id)}
                  aria-label={`选择 ${item.name}`}
                />
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.detail}</small>
                </span>
              </label>
            ))}
            {!filtered.length && (
              <p className="field-hint">没有可选择的内容。</p>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
