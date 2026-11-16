import { parseAppData, type AppData } from "./model";

const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Keep local conflicts in the draft, but never permit them to reach storage. */
export function rebaseAppData(draft: AppData, base: AppData, remote: AppData) {
  const conflicts: string[] = [];
  function fields<T extends object>(
    local: T,
    previous: T,
    incoming: T,
    label: string,
  ): T {
    const result = { ...incoming };
    for (const key of Object.keys(local) as (keyof T)[]) {
      if (equal(local[key], previous[key])) continue;
      if (
        !equal(incoming[key], previous[key]) &&
        !equal(incoming[key], local[key])
      ) {
        // Editors stamp updatedAt even when their substantive edits are disjoint.
        if (key === "updatedAt") {
          Object.assign(result, {
            [key]: [local[key], incoming[key]].sort().at(-1),
          });
          continue;
        }
        conflicts.push(label);
      }
      result[key] = local[key];
    }
    return result;
  }
  function items<T extends { id: string }>(
    local: T[],
    previous: T[],
    incoming: T[],
    label: string,
  ): T[] {
    const old = new Map(previous.map((item) => [item.id, item]));
    const here = new Map(local.map((item) => [item.id, item]));
    const there = new Map(incoming.map((item) => [item.id, item]));
    const merged = new Map<string, T>();
    for (const id of new Set([
      ...old.keys(),
      ...here.keys(),
      ...there.keys(),
    ])) {
      const b = old.get(id),
        d = here.get(id),
        r = there.get(id);
      if (!b) {
        if (d && r && !equal(d, r)) conflicts.push(label);
        if (d || r) merged.set(id, (d || r)!);
      } else if (!d || !r) {
        if (d && !equal(d, b)) {
          conflicts.push(`${label}的删除与编辑`);
          merged.set(id, d);
        }
        if (r && !equal(r, b)) conflicts.push(`${label}的删除与编辑`);
      } else merged.set(id, fields(d, b, r, label));
    }
    const sharedOrder = (list: T[]) =>
      list
        .filter(
          (item) => old.has(item.id) && here.has(item.id) && there.has(item.id),
        )
        .map((item) => item.id);
    const localOrder = sharedOrder(local),
      remoteOrder = sharedOrder(incoming),
      oldOrder = sharedOrder(previous);
    const reordered = !equal(localOrder, oldOrder);
    if (
      reordered &&
      !equal(remoteOrder, oldOrder) &&
      !equal(localOrder, remoteOrder)
    )
      conflicts.push(`${label}顺序`);
    const order = (reordered ? local : incoming)
      .map((item) => item.id)
      .filter((id) => merged.has(id));
    const ordered = new Set(order);
    for (const item of reordered ? incoming : local) {
      if (!merged.has(item.id) || ordered.has(item.id)) continue;
      order.push(item.id);
      ordered.add(item.id);
    }
    return order.map((id) => merged.get(id)!);
  }
  const result: AppData = {
    schemaVersion: 1,
    categories: items(
      draft.categories,
      base.categories,
      remote.categories,
      "分类",
    ),
    groups: items(draft.groups, base.groups, remote.groups, "分组"),
    websites: items(draft.websites, base.websites, remote.websites, "网站"),
    settings: fields(
      draft.settings,
      base.settings,
      remote.settings,
      "偏好设置",
    ),
  };
  try {
    return { data: parseAppData(result), conflicts: [...new Set(conflicts)] };
  } catch {
    // A concurrent parent removal must never orphan or silently remove a local child draft.
    return {
      data: draft,
      conflicts: [...new Set([...conflicts, "分类与分组归属"])],
    };
  }
}

export const conflictMessage = (conflicts: string[]) =>
  `${conflicts.join("、")}已在其他位置修改，与你的草稿冲突。草稿已保留，未覆盖本机的新内容；请检查修改或导出备份。`;
