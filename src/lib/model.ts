/** The navigation tree is Category → Group → Website. Array order is manual order. */
import { normalizeShortcut } from "./shortcut";

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
  createdAt: string;
}

export interface Group {
  id: string;
  categoryId: string;
  name: string;
  createdAt: string;
}

export interface Website {
  id: string;
  groupId: string;
  title: string;
  url: string;
  description: string;
  tags: string[];
  icon: string;
  color: string;
  favorite: boolean;
  visitCount: number;
  lastVisitedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  theme: "light" | "dark" | "system";
  view: "grid" | "list";
  density: "comfortable" | "compact";
  confirmBeforeDelete: boolean;
  autoStart: boolean;
  silentStart: boolean;
  closeToTray: boolean;
  toggleShortcut: string;
}

export interface AppData {
  schemaVersion: 1;
  categories: Category[];
  groups: Group[];
  websites: Website[];
  settings: AppSettings;
}

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export const DATA_LIMITS = {
  categories: 200,
  groups: 2000,
  websites: 20000,
} as const;

export function createId(prefix: string): string {
  const safePrefix =
    prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 30) || "item";
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  return `${safePrefix}-${random}`;
}

/** Accept normal domains, intranet hosts and IPv4/IPv6; never accept executable URLs. */
export function normalizeUrl(value: string): string {
  if (typeof value !== "string") throw new Error("请输入网站地址");
  const raw = value.trim();
  if (!raw) throw new Error("请输入网站地址");
  if (raw.length > 2048) throw new Error("网站地址不能超过 2048 个字符");
  if (/[\u0000-\u0020\u007f]/u.test(raw))
    throw new Error("网站地址不能包含空格或控制字符");
  if (raw.includes("\\")) throw new Error("网站地址不能包含反斜杠");
  let candidate = raw;
  if (candidate.startsWith("//")) {
    candidate = `https:${candidate}`;
  } else if (!/^https?:\/\//i.test(candidate)) {
    const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(candidate);
    const isHostPort = /^[^/?#]+:\d+(?:[/?#]|$)/u.test(candidate);
    if (hasScheme && !isHostPort)
      throw new Error("仅支持 http:// 或 https:// 网站地址");
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("网站地址格式不正确，请检查域名和端口");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error("仅支持 http:// 或 https:// 网站地址");
  }
  if (parsed.username || parsed.password)
    throw new Error("网站地址不能包含账号或密码");
  if (parsed.href.length > 2048)
    throw new Error("网站地址编码后超过 2048 个字符");
  return parsed.href;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${label}格式不正确`);
  return value as Record<string, unknown>;
}

function string(
  value: unknown,
  label: string,
  max: number,
  allowEmpty = false,
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!allowEmpty && !value.trim())
  ) {
    throw new Error(
      `${label}必须为${allowEmpty ? "不超过" : "1 至"} ${max} 个字符的文本`,
    );
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))
    throw new Error(`${label}含有不支持的控制字符`);
  return allowEmpty ? value : value.trim();
}

function id(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)
  )
    throw new Error(`${label} ID 不合法`);
  return value;
}

function color(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^#[a-f\d]{6}$/i.test(value))
    throw new Error(`${label}颜色必须为 #RRGGBB 格式`);
  return value;
}

function date(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length > 40)
    throw new Error(`${label}时间格式不正确`);
  const parts =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!parts || !Number.isFinite(Date.parse(value)))
    throw new Error(`${label}必须为 ISO 8601 时间`);
  const [, year, month, day, hour, minute, second, zone] = parts;
  const y = Number(year),
    m = Number(month),
    d = Number(day);
  const days = [
    31,
    y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > days[m - 1] ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59 ||
    (zone !== "Z" &&
      (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))
  ) {
    throw new Error(`${label}时间值不合法`);
  }
  return value;
}

function array(value: unknown, label: string, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit)
    throw new Error(`${label}必须为数组，且不能超过 ${limit} 条`);
  return value;
}

function choice<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T {
  if (typeof value !== "string" || !allowed.includes(value as T))
    throw new Error(`${label}设置不合法`);
  return value as T;
}

/** Validate the whole graph and construct fresh objects; unrecognized fields never enter app state. */
export function parseAppData(value: unknown): AppData {
  const input = record(value, "备份数据");
  if (input.schemaVersion !== 1)
    throw new Error("不支持此备份版本，请使用 LinkNest 版本 1 的 JSON 备份");
  const usedIds = new Set<string>();
  const uniqueId = (value: unknown, label: string) => {
    const result = id(value, label);
    if (usedIds.has(result)) throw new Error(`备份包含重复 ID：${result}`);
    usedIds.add(result);
    return result;
  };
  const categories = array(
    input.categories,
    "分类",
    DATA_LIMITS.categories,
  ).map((item): Category => {
    const entry = record(item, "分类");
    return {
      id: uniqueId(entry.id, "分类"),
      name: string(entry.name, "分类名称", 60),
      icon: string(entry.icon, "分类图标", 48),
      color: color(entry.color, "分类"),
      createdAt: date(entry.createdAt, "分类创建"),
    };
  });
  const categoryIds = new Set(categories.map((item) => item.id));
  const groups = array(input.groups, "分组", DATA_LIMITS.groups).map(
    (item): Group => {
      const entry = record(item, "分组");
      const categoryId = id(entry.categoryId, "所属分类");
      if (!categoryIds.has(categoryId))
        throw new Error("备份中的分组指向了不存在的分类");
      return {
        id: uniqueId(entry.id, "分组"),
        categoryId,
        name: string(entry.name, "分组名称", 60),
        createdAt: date(entry.createdAt, "分组创建"),
      };
    },
  );
  const groupIds = new Set(groups.map((item) => item.id));
  const websites = array(input.websites, "网站", DATA_LIMITS.websites).map(
    (item): Website => {
      const entry = record(item, "网站");
      const groupId = id(entry.groupId, "所属分组");
      if (!groupIds.has(groupId))
        throw new Error("备份中的网站指向了不存在的分组");
      const rawUrl = string(entry.url, "网站地址", 2048);
      if (!/^https?:\/\//i.test(rawUrl))
        throw new Error("备份中的网站地址必须以 http:// 或 https:// 开头");
      if (typeof entry.favorite !== "boolean")
        throw new Error("网站收藏状态不合法");
      if (
        typeof entry.visitCount !== "number" ||
        !Number.isSafeInteger(entry.visitCount) ||
        entry.visitCount < 0
      )
        throw new Error("网站访问次数不合法");
      const tags = array(entry.tags, "网站标签", 12).map((tag) =>
        string(tag, "标签", 30),
      );
      return {
        id: uniqueId(entry.id, "网站"),
        groupId,
        title: string(entry.title, "网站名称", 120),
        url: normalizeUrl(rawUrl),
        description: string(entry.description, "网站描述", 1000, true),
        tags: [...new Set(tags)],
        icon: string(entry.icon, "网站图标", 48),
        color: color(entry.color, "网站"),
        favorite: entry.favorite,
        visitCount: entry.visitCount,
        lastVisitedAt:
          entry.lastVisitedAt === null
            ? null
            : date(entry.lastVisitedAt, "最近访问"),
        createdAt: date(entry.createdAt, "网站创建"),
        updatedAt: date(entry.updatedAt, "网站更新"),
      };
    },
  );
  const settingsValue = record(input.settings, "应用设置");
  if (typeof settingsValue.confirmBeforeDelete !== "boolean")
    throw new Error("删除确认设置不合法");
  const settings: AppSettings = {
    ...settingsValue,
    theme: choice(settingsValue.theme, ["light", "dark", "system"], "主题"),
    view: choice(settingsValue.view, ["grid", "list"], "视图"),
    density: choice(settingsValue.density, ["comfortable", "compact"], "密度"),
    confirmBeforeDelete: settingsValue.confirmBeforeDelete,
    // Added after 1.0; older backups predate these flags. `devtoolsShortcut`
    // is the pre-1.1 field that used the same chord.
    autoStart: settingsValue.autoStart === true,
    silentStart: settingsValue.silentStart === true,
    closeToTray: settingsValue.closeToTray === true,
    toggleShortcut: normalizeShortcut(
      settingsValue.toggleShortcut ?? settingsValue.devtoolsShortcut,
    ),
  };
  const result: AppData = {
    schemaVersion: 1,
    categories,
    groups,
    websites,
    settings,
  };
  if (
    new TextEncoder().encode(JSON.stringify(result)).byteLength >
    MAX_BACKUP_BYTES
  )
    throw new Error("数据超过 10 MiB，请减少网站数量或缩短描述");
  return result;
}

export function reorderItems<T extends { id: string }>(
  items: T[],
  sourceId: string,
  targetId: string,
): T[] {
  const from = items.findIndex((item) => item.id === sourceId);
  const to = items.findIndex((item) => item.id === targetId);
  if (from === -1 || to === -1 || from === to) return items;
  const copy = [...items];
  const [moved] = copy.splice(from, 1);
  copy.splice(to, 0, moved);
  return copy;
}

export function removeCategory(data: AppData, categoryId: string): AppData {
  const removedGroups = new Set(
    data.groups
      .filter((group) => group.categoryId === categoryId)
      .map((group) => group.id),
  );
  return {
    ...data,
    categories: data.categories.filter((item) => item.id !== categoryId),
    groups: data.groups.filter((item) => !removedGroups.has(item.id)),
    websites: data.websites.filter((item) => !removedGroups.has(item.groupId)),
  };
}

export function removeGroup(data: AppData, groupId: string): AppData {
  return {
    ...data,
    groups: data.groups.filter((item) => item.id !== groupId),
    websites: data.websites.filter((item) => item.groupId !== groupId),
  };
}

/** Import as additional categories; every imported ID is renewed, even without a collision. */
export function mergeAppData(current: AppData, incoming: AppData): AppData {
  const source = parseAppData(incoming);
  const categoryIds = new Map(
    source.categories.map((item) => [item.id, createId("category")]),
  );
  const groupIds = new Map(
    source.groups.map((item) => [item.id, createId("group")]),
  );
  return parseAppData({
    schemaVersion: 1,
    categories: [
      ...current.categories,
      ...source.categories.map((item) => ({
        ...item,
        id: categoryIds.get(item.id)!,
      })),
    ],
    groups: [
      ...current.groups,
      ...source.groups.map((item) => ({
        ...item,
        id: groupIds.get(item.id)!,
        categoryId: categoryIds.get(item.categoryId)!,
      })),
    ],
    websites: [
      ...current.websites,
      ...source.websites.map((item) => ({
        ...item,
        id: createId("website"),
        groupId: groupIds.get(item.groupId)!,
      })),
    ],
    settings: current.settings,
  });
}

export function searchWebsites(data: AppData, query: string): Website[] {
  const terms = query
    .normalize("NFKC")
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  if (!terms.length) return data.websites;
  const categories = new Map(
    data.categories.map((item) => [item.id, item.name]),
  );
  const groups = new Map(data.groups.map((item) => [item.id, item]));
  return data.websites.filter((website) => {
    const group = groups.get(website.groupId);
    const text = [
      website.title,
      website.url,
      website.description,
      ...website.tags,
      group?.name,
      group ? categories.get(group.categoryId) : "",
    ]
      .join(" ")
      .normalize("NFKC")
      .toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
