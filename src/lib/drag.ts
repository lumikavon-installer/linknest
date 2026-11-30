import type { AppData } from "./model";

export type DragKind = "category" | "group" | "site";
export type DragItem = { kind: DragKind; id: string };
export type DropEdge = "before" | "after";
export type DropTarget = DragItem & { edge?: DropEdge };

const kinds: DragKind[] = ["category", "group", "site"];
export function dragKind(transfer: DataTransfer): DragKind | undefined {
  return kinds.find((kind) => transfer.types.includes(`text/linknest-${kind}`));
}
export function readDrag(transfer: DataTransfer): DragItem | undefined {
  const kind = dragKind(transfer);
  const id = kind && transfer.getData(`text/linknest-${kind}`);
  return kind && id ? { kind, id } : undefined;
}
export function dropEdge(
  target: HTMLElement,
  x: number,
  y: number,
  horizontal = false,
): DropEdge {
  const rect = target.getBoundingClientRect();
  return (
    horizontal ? x < rect.left + rect.width / 2 : y < rect.top + rect.height / 2
  )
    ? "before"
    : "after";
}

function place<T extends { id: string }>(
  items: T[],
  item: T,
  targetId?: string,
  edge: DropEdge = "after",
): T[] {
  const rest = items.filter((value) => value.id !== item.id);
  const index = rest.findIndex((value) => value.id === targetId);
  rest.splice(
    index < 0 ? rest.length : index + Number(edge === "after"),
    0,
    item,
  );
  return rest;
}

/** Resolve every ID against the current tree; a stale drag never recreates an item. */
export function dropNavigation(
  data: AppData,
  source: DragItem,
  target: DropTarget,
): AppData {
  if (source.kind === target.kind && source.id === target.id) return data;
  if (source.kind === "category" && target.kind === "category") {
    const category = data.categories.find((item) => item.id === source.id);
    if (!category || !data.categories.some((item) => item.id === target.id))
      throw new Error("拖动的分类已变化，请重新拖动。");
    return {
      ...data,
      categories: place(data.categories, category, target.id, target.edge),
    };
  }
  if (
    source.kind === "group" &&
    (target.kind === "group" || target.kind === "category")
  ) {
    const group = data.groups.find((item) => item.id === source.id);
    const categoryId =
      target.kind === "category"
        ? target.id
        : data.groups.find((item) => item.id === target.id)?.categoryId;
    if (!group || !data.categories.some((item) => item.id === categoryId))
      throw new Error("拖动的分组或目标分类已变化，请重新拖动。");
    if (target.kind === "category" && group.categoryId === categoryId)
      return data;
    if (
      group.categoryId !== categoryId &&
      data.groups.some(
        (item) =>
          item.id !== group.id &&
          item.categoryId === categoryId &&
          item.name.toLowerCase() === group.name.toLowerCase(),
      )
    )
      throw new Error("目标分类中已存在同名分组，请先修改分组名称。");
    const anchor =
      target.kind === "group"
        ? target.id
        : data.groups.filter((item) => item.categoryId === categoryId).at(-1)
            ?.id;
    return {
      ...data,
      groups: place(
        data.groups,
        { ...group, categoryId: categoryId! },
        anchor,
        target.edge,
      ),
    };
  }
  if (
    source.kind === "site" &&
    (target.kind === "site" || target.kind === "group")
  ) {
    const website = data.websites.find((item) => item.id === source.id);
    const groupId =
      target.kind === "group"
        ? target.id
        : data.websites.find((item) => item.id === target.id)?.groupId;
    if (!website || !data.groups.some((item) => item.id === groupId))
      throw new Error("拖动的网站或目标分组已变化，请重新拖动。");
    if (target.kind === "group" && website.groupId === groupId) return data;
    if (
      website.groupId !== groupId &&
      data.websites.some(
        (item) =>
          item.id !== website.id &&
          item.groupId === groupId &&
          item.url === website.url,
      )
    )
      throw new Error("目标分组中已存在相同网址，请检查后再移动。");
    const anchor =
      target.kind === "site"
        ? target.id
        : data.websites.filter((item) => item.groupId === groupId).at(-1)?.id;
    const moved =
      website.groupId === groupId
        ? website
        : {
            ...website,
            groupId: groupId!,
            updatedAt: new Date().toISOString(),
          };
    return {
      ...data,
      websites: place(data.websites, moved, anchor, target.edge),
    };
  }
  return data;
}
