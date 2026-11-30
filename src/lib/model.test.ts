import { describe, expect, it } from 'vitest';
import { createInitialData } from './seed';
import { createExampleData } from '../test/fixtures';
import { createId, mergeAppData, normalizeUrl, parseAppData, removeCategory, removeGroup, reorderItems, searchWebsites } from './model';

describe('website URL validation', () => {
  it('normalizes domains and supports explicit intranet protocols and ports', () => {
    expect(normalizeUrl(' example.com/path?q=1 ')).toBe('https://example.com/path?q=1');
    expect(normalizeUrl('localhost:1420')).toBe('https://localhost:1420/');
    expect(normalizeUrl('http://192.168.1.1:8080/admin')).toBe('http://192.168.1.1:8080/admin');
    expect(normalizeUrl('http://[::1]:8080')).toBe('http://[::1]:8080/');
    expect(normalizeUrl('https://例子.测试')).toContain('xn--');
  });
  it.each(['javascript:alert(1)', 'data:text/html,test', 'file:///etc/passwd', 'ftp://example.com', 'https://user:password@example.com', 'https://example.com\\evil', 'https://example.com/a b', 'https://example.com\n/evil'])('rejects unsafe or malformed URL %s', value => {
    expect(() => normalizeUrl(value)).toThrow();
  });
});

describe('backup schema and referential integrity', () => {
  it('starts with an empty, valid navigation tree and default settings', () => {
    const initial = createInitialData();
    expect(initial).toMatchObject({ schemaVersion: 1, categories: [], groups: [], websites: [], settings: { theme: 'light', view: 'grid', toggleShortcut: 'Alt+Shift+B' } });
    expect(parseAppData(initial)).toEqual(initial);
  });
  it('defaults native startup flags for backups created before they existed', () => {
    const data = createExampleData();
    const settings: Record<string, unknown> = { ...data.settings };
    delete settings.autoStart;
    delete settings.silentStart;
    delete settings.closeToTray;
    const result = parseAppData({ ...data, settings });
    expect(result.settings).toMatchObject({
      autoStart: false,
      silentStart: false,
      closeToTray: false,
    });
  });
  it('migrates the legacy devtools shortcut to the window toggle binding', () => {
    const data = createExampleData();
    const settings: Record<string, unknown> = { ...data.settings, devtoolsShortcut: 'Ctrl+Shift+D' };
    delete settings.toggleShortcut;
    const result = parseAppData({ ...data, settings });
    expect(result.settings.toggleShortcut).toBe('Ctrl+Shift+D');
  });
  it('accepts the complete starter navigation and strips unexpected fields', () => {
    const seed = createExampleData();
    const input = { ...seed, externalScript: 'bad', categories: seed.categories.map(item => ({ ...item, unsafe: true })) };
    const result = parseAppData(input);
    expect(result.categories).toHaveLength(6);
    expect(result.groups).toHaveLength(16);
    expect(result.websites).toHaveLength(43);
    expect(result).not.toHaveProperty('externalScript');
    expect(result.categories[0]).not.toHaveProperty('unsafe');
  });
  it('rejects unsupported versions without migrating or guessing', () => {
    expect(() => parseAppData({ ...createExampleData(), schemaVersion: 2 })).toThrow('版本');
  });
  it('rejects globally duplicated IDs, including collisions across entity types', () => {
    const data = createExampleData();
    data.websites[0].id = data.categories[0].id;
    expect(() => parseAppData(data)).toThrow('重复 ID');
  });
  it('rejects both kinds of orphan references', () => {
    const badGroup = createExampleData();
    badGroup.groups[0].categoryId = 'missing';
    expect(() => parseAppData(badGroup)).toThrow('不存在的分类');
    const badWebsite = createExampleData();
    badWebsite.websites[0].groupId = 'missing';
    expect(() => parseAppData(badWebsite)).toThrow('不存在的分组');
  });
  it('rejects unsafe imported URLs instead of merely trusting the file extension', () => {
    const data = createExampleData();
    data.websites[0].url = 'javascript:alert(1)';
    expect(() => parseAppData(data)).toThrow();
  });
  it('rejects impossible calendar dates and unsafe visit counters', () => {
    const data = createExampleData();
    data.categories[0].createdAt = '2025-02-30T00:00:00Z';
    expect(() => parseAppData(data)).toThrow('时间值');
    data.categories[0].createdAt = '2024-02-29T00:00:00Z';
    data.websites[0].visitCount = Number.MAX_SAFE_INTEGER + 1;
    expect(() => parseAppData(data)).toThrow('访问次数');
  });
  it('rejects oversized text and invalid colors', () => {
    const data = createExampleData();
    data.websites[0].description = 'a'.repeat(1001);
    expect(() => parseAppData(data)).toThrow('网站描述');
    data.websites[0].description = '';
    data.categories[0].color = 'url(https://bad.example)';
    expect(() => parseAppData(data)).toThrow('颜色');
  });
});

describe('hierarchical changes', () => {
  it('deleting a category removes its descendant groups and websites only', () => {
    const data = createExampleData();
    const before = JSON.stringify(data);
    const removed = new Set(data.groups.filter(item => item.categoryId === data.categories[0].id).map(item => item.id));
    const result = removeCategory(data, data.categories[0].id);
    expect(result.groups.every(group => !removed.has(group.id))).toBe(true);
    expect(result.websites.every(site => !removed.has(site.groupId))).toBe(true);
    expect(result.websites.length).toBe(data.websites.filter(site => !removed.has(site.groupId)).length);
    expect(JSON.stringify(data)).toBe(before);
    expect(() => parseAppData(result)).not.toThrow();
  });
  it('deleting a group keeps its category and sibling groups', () => {
    const data = createExampleData();
    const result = removeGroup(data, data.groups[0].id);
    expect(result.categories).toEqual(data.categories);
    expect(result.groups).toHaveLength(data.groups.length - 1);
    expect(result.websites.some(site => site.groupId === data.groups[0].id)).toBe(false);
    expect(() => parseAppData(result)).not.toThrow();
  });
  it('reorders without mutating the source or silently losing IDs', () => {
    const source = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(reorderItems(source, 'a', 'c').map(item => item.id)).toEqual(['b', 'c', 'a']);
    expect(reorderItems(source, 'c', 'a').map(item => item.id)).toEqual(['c', 'a', 'b']);
    expect(source.map(item => item.id)).toEqual(['a', 'b', 'c']);
    expect(reorderItems(source, 'unknown', 'a')).toBe(source);
  });
  it('merges the same backup twice with fresh IDs and intact parent links', () => {
    const current = createExampleData();
    const imported = createExampleData();
    imported.settings.theme = 'dark';
    const once = mergeAppData(current, imported);
    const twice = mergeAppData(once, imported);
    expect(twice.categories).toHaveLength(current.categories.length * 3);
    expect(twice.websites).toHaveLength(current.websites.length * 3);
    expect(twice.settings.theme).toBe('light');
    const ids = [...twice.categories, ...twice.groups, ...twice.websites].map(item => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(() => parseAppData(twice)).not.toThrow();
  });
});

describe('global search', () => {
  it('searches titles, URLs, descriptions, tags and both ancestor labels', () => {
    const data = createExampleData();
    expect(searchWebsites(data, 'GITHUB')[0].title).toBe('GitHub');
    expect(searchWebsites(data, 'developer.mozilla')[0].title).toBe('MDN Web Docs');
    expect(searchWebsites(data, '设计 灵感').every(site => data.groups.some(group => group.id === site.groupId))).toBe(true);
    expect(searchWebsites(data, '工作台 常用网站')).toHaveLength(8);
    expect(searchWebsites(data, '     ')).toHaveLength(data.websites.length);
    expect(searchWebsites(data, 'nonexistent-word-that-is-not-in-seed')).toHaveLength(0);
  });
  it('creates valid distinct IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, () => createId('site')));
    expect(ids.size).toBe(100);
    for (const value of ids) expect(value).toMatch(/^site-[A-Za-z0-9-]+$/);
  });
});
