import { describe, expect, it } from 'vitest';
import { createExampleData } from '../test/fixtures';
import { parseAppData, type Website } from './model';
import { cleanupLegacyStarter } from './starter';

describe('legacy starter cleanup', () => {
  it('removes all unchanged examples without mutating data or settings', () => {
    const data = createExampleData();
    const original = structuredClone(data);
    Object.assign(data.settings, { futureLocalSetting: { keep: true } });
    original.settings = structuredClone(data.settings);
    const cleaned = cleanupLegacyStarter(data);
    expect(cleaned).toEqual({ ...data, categories: [], groups: [], websites: [] });
    expect(cleaned.settings).toBe(data.settings);
    expect(data).toEqual(original);
    expect(parseAppData(cleaned)).toEqual(cleaned);
    expect(cleanupLegacyStarter(cleaned)).toBe(cleaned);
  });

  const changes: [keyof Website, unknown][] = [
    ['title', 'My GitHub'], ['url', 'https://github.com'],
    ['description', 'Mine'], ['tags', ['Mine']], ['tags', ['代码', '开发']],
    ['icon', 'custom'], ['color', '#123456'], ['groupId', 'group-ai-chat'],
    ['favorite', false], ['visitCount', 1], ['lastVisitedAt', '2026-01-02T00:00:00Z'],
    ['updatedAt', '2026-01-02T00:00:00Z'],
  ];
  it.each(changes)('retains a changed %s and the website’s current ancestors', (key, value) => {
    const data = createExampleData();
    Object.assign(data.websites[0], { [key]: value });
    const retained = structuredClone(data.websites[0]);
    const cleaned = cleanupLegacyStarter(data);
    expect(cleaned.websites).toEqual([retained]);
    expect(cleaned.groups).toHaveLength(1);
    expect(cleaned.groups[0].id).toBe(retained.groupId);
    expect(cleaned.categories).toHaveLength(1);
    expect(cleaned.categories[0].id).toBe(cleaned.groups[0].categoryId);
    expect(() => parseAppData(cleaned)).not.toThrow();
  });

  it('ignores creation time but protects a website edited after creation', () => {
    const data = createExampleData();
    for (const item of [...data.categories, ...data.groups, ...data.websites])
      item.createdAt = '2025-01-01T00:00:00Z';
    for (const item of data.websites) item.updatedAt = item.createdAt;
    expect(cleanupLegacyStarter(data).categories).toEqual([]);
    data.websites[0].updatedAt = '2025-01-02T00:00:00Z';
    expect(cleanupLegacyStarter(data).websites).toEqual([data.websites[0]]);
  });

  it('keeps new IDs even when all other fields copy the template', () => {
    const data = createExampleData();
    const category = { ...data.categories[0], id: 'category-custom' };
    const group = { ...data.groups[0], id: 'group-custom', categoryId: category.id };
    const site = { ...data.websites[0], id: 'website-custom', groupId: group.id };
    const nested = { ...data.websites[0], id: 'website-added-under-default' };
    const empty = { ...group, id: 'group-empty-custom', categoryId: 'category-ai' };
    data.categories.push(category);
    data.groups.push(group, empty);
    data.websites.push(site, nested);
    const cleaned = cleanupLegacyStarter(data);
    expect(cleaned.websites).toEqual([site, nested]);
    expect(cleaned.groups.map(item => item.id)).toEqual(['group-work-frequent', group.id, empty.id]);
    expect(cleaned.categories.map(item => item.id)).toEqual(['category-work', 'category-ai', category.id]);
    expect(() => parseAppData(cleaned)).not.toThrow();
  });

  it('keeps modified empty containers and preserves a moved group’s new parent', () => {
    const data = createExampleData();
    data.groups[0].categoryId = 'category-ai';
    data.groups[1].name = 'My office links';
    data.categories[2].icon = 'custom';
    data.categories[3].color = '#123456';
    const cleaned = cleanupLegacyStarter(data);
    expect(cleaned.groups).toEqual(data.groups.slice(0, 2));
    expect(cleaned.categories.map(item => item.id)).toEqual(['category-work', 'category-ai', 'category-design', 'category-dev']);
    expect(cleaned.websites).toEqual([]);
    expect(() => parseAppData(cleaned)).not.toThrow();
  });
});
