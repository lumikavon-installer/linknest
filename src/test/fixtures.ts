import template from "../../resources/legacy-starter.json";
import { type AppData } from "../lib/model";
import { createInitialData } from "../lib/seed";

/** The former bundled examples, reserved for tests and legacy migration. */
export function createExampleData(): AppData {
  const now = new Date().toISOString();
  return {
    ...createInitialData(),
    categories: template.categories.map((item) => ({
      ...item,
      createdAt: now,
    })),
    groups: template.groups.map((item) => ({ ...item, createdAt: now })),
    websites: template.websites.map((item) => ({
      ...item,
      tags: [...item.tags],
      createdAt: now,
      updatedAt: now,
    })),
  };
}
