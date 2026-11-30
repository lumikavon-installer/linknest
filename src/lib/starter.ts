import template from "../../resources/legacy-starter.json";
import { type AppData } from "./model";

function matches(item: object, original: object, website = false): boolean {
  const fields = Object.entries(item).filter(
    ([key]) => key !== "createdAt" && !(website && key === "updatedAt"),
  );
  return (
    fields.length === Object.keys(original).length &&
    fields.every(
      ([key, value]) =>
        JSON.stringify(value) ===
        JSON.stringify((original as Record<string, unknown>)[key]),
    )
  );
}

const categories = new Map(template.categories.map((item) => [item.id, item]));
const groups = new Map(template.groups.map((item) => [item.id, item]));
const websites = new Map(template.websites.map((item) => [item.id, item]));

/** Only untouched legacy examples are removed; retained children keep their ancestors. */
export function cleanupLegacyStarter(data: AppData): AppData {
  const keptWebsites = data.websites.filter((item) => {
    const original = websites.get(item.id);
    return (
      !original ||
      item.updatedAt !== item.createdAt ||
      !matches(item, original, true)
    );
  });
  const usedGroups = new Set(keptWebsites.map((item) => item.groupId));
  const keptGroups = data.groups.filter((item) => {
    const original = groups.get(item.id);
    return !original || usedGroups.has(item.id) || !matches(item, original);
  });
  const usedCategories = new Set(keptGroups.map((item) => item.categoryId));
  const keptCategories = data.categories.filter((item) => {
    const original = categories.get(item.id);
    return !original || usedCategories.has(item.id) || !matches(item, original);
  });
  if (
    keptWebsites.length === data.websites.length &&
    keptGroups.length === data.groups.length &&
    keptCategories.length === data.categories.length
  )
    return data;
  return {
    ...data,
    categories: keptCategories,
    groups: keptGroups,
    websites: keptWebsites,
  };
}
