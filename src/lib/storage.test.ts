import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExampleData } from '../test/fixtures';

const native = vi.hoisted(() => ({ enabled: false, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => native.enabled, invoke: native.invoke }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ readTextFile: vi.fn(), writeTextFile: vi.fn(), stat: vi.fn() }));

const mainKey = 'linknest:data:v1';
const backupKey = 'linknest:data:backup:v1';
const cleanupKey = 'linknest:defaults-cleaned:v1';
const cleanupBackupKey = 'linknest:data:before-default-cleanup:v1';
let values: Map<string, string>;
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.resetModules();
  native.enabled = false;
  native.invoke.mockReset();
  values = new Map();
  // Existing persistence tests model a profile that already completed migration.
  values.set(cleanupKey, '1');
  storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  };
  vi.stubGlobal('window', { localStorage: storage, open: vi.fn(), setTimeout, clearTimeout });
});
afterEach(() => vi.unstubAllGlobals());

describe('browser persistence and recovery', () => {
  it('returns null only when both primary data and backup are absent', async () => {
    const platform = await import('./platform');
    await expect(platform.loadAppData()).resolves.toBeNull();
    expect(storage.setItem).toHaveBeenCalledWith(cleanupKey, '1');
    expect(values.has(mainKey)).toBe(false);
  });
  it('keeps a known-good prior snapshot when saving', async () => {
    const platform = await import('./platform');
    const initial = createExampleData();
    const original = JSON.stringify(initial);
    values.set(mainKey, original);
    await platform.loadAppData();
    initial.websites[0].title = '修改后的名称';
    await platform.persistAppData(initial);
    expect(values.get(backupKey)).toBe(original);
    expect(JSON.parse(values.get(mainKey)!).websites[0].title).toBe('修改后的名称');
  });
  it('recovers a valid backup and reports recovery without overwriting the damaged original', async () => {
    const platform = await import('./platform');
    values.set(mainKey, '{broken');
    values.set(backupKey, JSON.stringify(createExampleData()));
    const recovered = await platform.loadAppData();
    expect(recovered?.categories[0].name).toBe('工作台');
    await expect(platform.getStorageWarning()).resolves.toContain('恢复');
    expect(values.get(mainKey)).toBe('{broken');
    await platform.persistAppData(recovered!);
    expect(() => JSON.parse(values.get(backupKey)!)).not.toThrow();
  });
  it('surfaces unrecoverable corruption instead of resetting user data', async () => {
    const platform = await import('./platform');
    values.set(mainKey, '{broken');
    values.set(backupKey, '{also-broken');
    await expect(platform.loadAppData()).rejects.toThrow('均无法读取');
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it('leaves the primary intact when a storage write fails and permits a later retry', async () => {
    const platform = await import('./platform');
    const initial = createExampleData();
    const original = JSON.stringify(initial);
    values.set(mainKey, original);
    await platform.loadAppData();
    let fail = true;
    storage.setItem.mockImplementation((key: string, value: string) => {
      if (key === mainKey && fail) throw new Error('QuotaExceededError');
      values.set(key, value);
    });
    initial.websites[0].title = '新名称';
    await expect(platform.persistAppData(initial)).rejects.toThrow('保存失败');
    expect(values.get(mainKey)).toBe(original);
    fail = false;
    await platform.persistAppData(initial);
    expect(JSON.parse(values.get(mainKey)!).websites[0].title).toBe('新名称');
  });
  it('rejects a stale browser window rather than overwriting another window’s changes', async () => {
    const platform = await import('./platform');
    const initial = createExampleData();
    values.set(mainKey, JSON.stringify(initial));
    await platform.loadAppData();
    const external = createExampleData();
    external.websites[0].title = '另一窗口的新名称';
    const externalText = JSON.stringify(external);
    values.set(mainKey, externalText);
    await expect(platform.persistAppData(initial)).rejects.toThrow('其他窗口');
    expect(values.get(mainKey)).toBe(externalText);
  });
});

describe('one-time browser default cleanup', () => {
  beforeEach(() => {
    values.delete(cleanupKey);
    vi.stubGlobal('navigator', { locks: { request: vi.fn(async (_name: string, task: () => unknown) => task()) } });
  });

  it('backs up the complete original, preserves settings and keeps the automatic backup untouched', async () => {
    const data = createExampleData();
    Object.assign(data.settings, { localFutureSetting: { keep: true } });
    const original = '\uFEFF' + JSON.stringify(data, null, 2);
    values.set(mainKey, original);
    values.set(backupKey, 'do not replace this prior backup');
    const platform = await import('./platform');
    expect(await platform.loadAppData()).toEqual({ ...data, categories: [], groups: [], websites: [] });
    expect(values.get(cleanupBackupKey)).toBe(original);
    expect(values.get(backupKey)).toBe('do not replace this prior backup');
    expect(values.get(cleanupKey)).toBe('1');
    expect(JSON.parse(values.get(mainKey)!).settings).toEqual(data.settings);
  });

  it('protects edits in the raw source before URL and whitespace normalization', async () => {
    const data = createExampleData();
    data.websites[0].url = 'https://github.com';
    data.websites[1].title = ' Figma ';
    data.websites[2].tags.push('笔记');
    values.set(mainKey, JSON.stringify(data));
    const platform = await import('./platform');
    const loaded = await platform.loadAppData();
    expect(loaded?.websites.map(item => item.id)).toEqual(['website-1', 'website-2', 'website-3']);
    expect(loaded?.groups.map(item => item.id)).toEqual(['group-work-frequent']);
    expect(loaded?.categories.map(item => item.id)).toEqual(['category-work']);
  });

  it('never cleans again after reload or after importing the old examples', async () => {
    values.set(mainKey, JSON.stringify(createExampleData()));
    let platform = await import('./platform');
    await platform.loadAppData();
    const originalBackup = values.get(cleanupBackupKey);
    const imported = createExampleData();
    await platform.persistAppData(imported);
    vi.resetModules();
    platform = await import('./platform');
    expect(await platform.loadAppData()).toEqual(imported);
    expect(values.get(cleanupBackupKey)).toBe(originalBackup);
  });

  it('marks an empty profile without saving examples and protects a later import', async () => {
    const platform = await import('./platform');
    expect(await platform.loadAppData()).toBeNull();
    expect(values.get(cleanupKey)).toBe('1');
    expect(values.has(mainKey)).toBe(false);
    expect(values.has(cleanupBackupKey)).toBe(false);
    const imported = createExampleData();
    await platform.persistAppData(imported);
    expect(await platform.loadAppData()).toEqual(imported);
  });

  it.each([cleanupBackupKey, mainKey])('keeps original data and does not mark completion when writing %s fails', async keyToFail => {
    const original = JSON.stringify(createExampleData());
    values.set(mainKey, original);
    storage.setItem.mockImplementation((key: string, value: string) => {
      if (key === keyToFail) throw new Error('QuotaExceededError');
      values.set(key, value);
    });
    const platform = await import('./platform');
    await expect(platform.loadAppData()).rejects.toThrow('清理未完成');
    expect(values.get(mainKey)).toBe(original);
    expect(values.has(cleanupKey)).toBe(false);
    storage.setItem.mockImplementation((key: string, value: string) => { values.set(key, value); });
    expect((await platform.loadAppData())?.websites).toEqual([]);
    expect(values.get(cleanupBackupKey)).toBe(original);
  });

  it('keeps a complete backup if the final completion marker fails and permits a safe retry', async () => {
    const original = JSON.stringify(createExampleData());
    values.set(mainKey, original);
    storage.setItem.mockImplementation((key: string, value: string) => {
      if (key === cleanupKey) throw new Error('QuotaExceededError');
      values.set(key, value);
    });
    const platform = await import('./platform');
    await expect(platform.loadAppData()).rejects.toThrow('清理未完成');
    expect(values.get(cleanupBackupKey)).toBe(original);
    expect(values.has(cleanupKey)).toBe(false);
    storage.setItem.mockImplementation((key: string, value: string) => { values.set(key, value); });
    expect((await platform.loadAppData())?.websites).toEqual([]);
    expect(values.get(cleanupKey)).toBe('1');
  });

  it('preserves an existing cleanup backup and reports a conflicting source', async () => {
    const original = JSON.stringify(createExampleData());
    values.set(mainKey, original);
    values.set(cleanupBackupKey, '{damaged prior backup');
    const platform = await import('./platform');
    await expect(platform.loadAppData()).rejects.toThrow('备份已存在');
    expect(values.get(mainKey)).toBe(original);
    expect(values.get(cleanupBackupKey)).toBe('{damaged prior backup');
    expect(values.has(cleanupKey)).toBe(false);
  });

  it('rejects a changed snapshot immediately before saving cleanup', async () => {
    const original = JSON.stringify(createExampleData());
    const external = createExampleData();
    external.websites[0].title = 'Another window changed this';
    const externalText = JSON.stringify(external);
    values.set(mainKey, original);
    storage.setItem.mockImplementation((key: string, value: string) => {
      values.set(key, value);
      if (key === cleanupBackupKey) values.set(mainKey, externalText);
    });
    const platform = await import('./platform');
    await expect(platform.loadAppData()).rejects.toThrow('其他窗口');
    expect(values.get(mainKey)).toBe(externalText);
    expect(values.has(cleanupKey)).toBe(false);
  });

  it('defers cleanup during corruption recovery and keeps both original byte strings', async () => {
    const backup = JSON.stringify(createExampleData());
    values.set(mainKey, '{broken primary');
    values.set(backupKey, backup);
    const platform = await import('./platform');
    expect((await platform.loadAppData())?.websites).toHaveLength(43);
    expect(values.get(mainKey)).toBe('{broken primary');
    expect(values.get(backupKey)).toBe(backup);
    expect(values.has(cleanupKey)).toBe(false);
    await expect(platform.getStorageWarning()).resolves.toContain('清理');
  });

  it('does not modify data when safe cross-window locking is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    const original = JSON.stringify(createExampleData());
    values.set(mainKey, original);
    const platform = await import('./platform');
    await expect(platform.loadAppData()).rejects.toThrow('存储锁');
    expect(values.get(mainKey)).toBe(original);
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});

describe('native persistence queue', () => {
  function store(write: (data: ReturnType<typeof createExampleData>) => Promise<void> = async () => {}) {
    let data = createExampleData(), revision = 0;
    const saves = vi.fn(async (args: {data: typeof data; expectedRevision: string}) => {
      if (args.expectedRevision !== String(revision)) throw 'SYNC_LOCAL_CHANGED';
      await write(args.data);
      data = structuredClone(args.data); revision++;
      return String(revision);
    });
    native.invoke.mockImplementation((command, args) => command === 'load_data' ? Promise.resolve({data: structuredClone(data), revision: String(revision)}) : saves(args));
    return { saves, remote: (next: typeof data) => { data = next; revision++; }, read: () => data };
  }
  it('serializes saves and captures each snapshot before UI mutation', async () => {
    native.enabled = true;
    const releases: (() => void)[] = [];
    const disk = store(() => new Promise<void>(resolve => releases.push(resolve)));
    const platform = await import('./platform');
    const data = createExampleData();
    const originalTitle = data.websites[0].title;
    const first = platform.persistAppData(data);
    data.websites[0].title = '第二份快照';
    const second = platform.persistAppData(data);
    data.websites[0].title = '尚未保存的第三份状态';
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(1));
    expect(disk.saves.mock.calls[0][0].data.websites[0].title).toBe(originalTitle);
    releases[0]();
    await first;
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(2));
    expect(disk.saves.mock.calls[1][0].data.websites[0].title).toBe('第二份快照');
    releases[1]();
    await second;
  });
  it('surfaces native read errors instead of falling back to browser data', async () => {
    native.enabled = true;
    native.invoke.mockRejectedValue('磁盘只读');
    const platform = await import('./platform');
    await expect(platform.loadAppData()).rejects.toThrow('磁盘只读');
    expect(storage.getItem).not.toHaveBeenCalled();
  });
  it('waits for a newer write enqueued while close is awaiting an older write', async () => {
    native.enabled = true;
    const releases: (() => void)[] = [];
    const disk = store(() => new Promise<void>(resolve => releases.push(resolve)));
    const platform = await import('./platform');
    const data = createExampleData();
    const first = platform.persistAppData(data);
    let flushed = false;
    const flush = platform.flushPendingSaves().then(() => { flushed = true; });
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(1));
    data.websites[0].title = '关闭前的最后修改';
    const second = platform.persistAppData(data);
    releases[0]();
    await first;
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(2));
    expect(flushed).toBe(false);
    expect(disk.saves).toHaveBeenCalledTimes(2);
    releases[1]();
    await second;
    await flush;
    expect(flushed).toBe(true);
  });
  it('keeps the latest save failure visible to close until a later save succeeds', async () => {
    native.enabled = true;
    store(vi.fn().mockRejectedValueOnce('磁盘已满').mockResolvedValue(undefined));
    const platform = await import('./platform');
    const data = createExampleData();
    await expect(platform.persistAppData(data)).rejects.toThrow('磁盘已满');
    await expect(platform.flushPendingSaves()).rejects.toThrow('磁盘已满');
    await platform.persistAppData(data);
    await expect(platform.flushPendingSaves()).resolves.toBeUndefined();
  });
  it('lets a newer successful snapshot supersede an earlier failure during flush', async () => {
    native.enabled = true;
    let rejectFirst: (error: string) => void = () => undefined;
    const disk = store(vi.fn().mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectFirst = reject; })).mockResolvedValue(undefined));
    const platform = await import('./platform');
    const data = createExampleData();
    const first = platform.persistAppData(data);
    const firstAssertion = expect(first).rejects.toThrow('第一次失败');
    const flush = platform.flushPendingSaves();
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(1));
    const second = platform.persistAppData(data);
    rejectFirst('第一次失败');
    await firstAssertion;
    await second;
    await expect(flush).resolves.toBeUndefined();
  });
  it('rebases a pending bookmark write onto remote preferences without changing local-only settings', async () => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    let draft = (await platform.loadAppData())!;
    draft.websites[0].title = 'Local bookmark draft';
    const remote = structuredClone(disk.read());
    remote.settings.theme = 'dark';
    remote.settings.silentStart = true;
    const task = platform.persistAppData(draft).then(saved => { draft = saved; });
    disk.remote(remote);
    const refresh = platform.refreshAppData(() => draft);
    await task;
    expect((await refresh).data?.settings.theme).toBe('dark');
    expect(disk.read().websites[0].title).toBe('Local bookmark draft');
    expect(disk.read().settings.theme).toBe('dark');
    expect(disk.read().settings.silentStart).toBe(true);
    expect(disk.read().settings.toggleShortcut).toBe(draft.settings.toggleShortcut);
  });
  it('keeps conflicting preference drafts unsaved and preserves the synchronized store', async () => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    const draft = (await platform.loadAppData())!;
    draft.settings.theme = 'system';
    const remote = structuredClone(disk.read());
    remote.settings.theme = 'dark';
    disk.remote(remote);
    await expect(platform.persistAppData(draft)).rejects.toThrow('草稿冲突');
    expect(disk.saves).not.toHaveBeenCalled();
    expect(disk.read().settings.theme).toBe('dark');
    expect(draft.settings.theme).toBe('system');
  });
  it('merges independent CLI rows and different fields of one row into the full document', async () => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    const draft = (await platform.loadAppData())!;
    draft.websites[0].title = 'Local title';
    draft.groups[0].name = 'Local group';
    const remote = structuredClone(disk.read());
    remote.categories[1].name = 'CLI category';
    remote.websites[0].description = 'CLI description';
    remote.websites[1].tags = ['cli'];
    remote.websites.push({ ...remote.websites[0], id: 'site-cli-created', title: 'CLI new site' });
    disk.remote(remote);
    const saved = await platform.persistAppData(draft);
    expect(saved).toEqual(disk.read());
    expect(saved.categories[1].name).toBe('CLI category');
    expect(saved.groups[0].name).toBe('Local group');
    expect(saved.websites[0]).toMatchObject({ title: 'Local title', description: 'CLI description' });
    expect(saved.websites[1].tags).toEqual(['cli']);
    expect(saved.websites.at(-1)?.title).toBe('CLI new site');
    expect(disk.saves.mock.calls[0][0].expectedRevision).toBe('1');
  });
  it('preserves both drafts when the CLI creates the first document after startup read', async () => {
    native.enabled = true;
    const disk = store();
    native.invoke.mockResolvedValueOnce({ data: null, revision: 'missing' });
    const platform = await import('./platform');
    await expect(platform.loadAppData()).resolves.toBeNull();
    const draft = createExampleData();
    draft.websites[0].title = 'Unsaved first-run draft';
    const remote = structuredClone(disk.read());
    remote.websites[0].title = 'CLI created first';
    disk.remote(remote);
    await expect(platform.persistAppData(draft)).rejects.toThrow('初始导航');
    expect(disk.saves).not.toHaveBeenCalled();
    expect(disk.read()).toEqual(remote);
    const refreshed = await platform.refreshAppData(() => draft);
    expect(refreshed.conflicts).toContain('初始导航');
    expect(refreshed.data).toEqual(draft);
  });
  it('keeps CLI deletions removed through refresh and a subsequent local save', async () => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    let draft = (await platform.loadAppData())!;
    const deleted = draft.websites[0].id;
    const remote = structuredClone(disk.read());
    remote.websites = remote.websites.filter(site => site.id !== deleted);
    disk.remote(remote);
    draft.settings.density = 'compact';
    draft = (await platform.refreshAppData(() => draft)).data!;
    expect(draft.websites.some(site => site.id === deleted)).toBe(false);
    expect(draft.settings.density).toBe('compact');
    await platform.persistAppData(draft);
    expect(disk.read().websites.some(site => site.id === deleted)).toBe(false);
    expect(disk.read().settings.density).toBe('compact');
  });
  it.each(['same-field', 'remote-delete', 'local-delete', 'parent-delete'] as const)('rejects %s conflicts without overwriting CLI data or losing the draft', async kind => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    const draft = (await platform.loadAppData())!;
    const remote = structuredClone(disk.read());
    draft.websites[0].title = 'Unsaved local title';
    if (kind === 'same-field') remote.websites[0].title = 'CLI title';
    if (kind === 'remote-delete') remote.websites.shift();
    if (kind === 'local-delete') { draft.websites.shift(); remote.websites[0].title = 'CLI title'; }
    if (kind === 'parent-delete') {
      const group = remote.groups[0].id;
      remote.groups.shift();
      remote.websites = remote.websites.filter(site => site.groupId !== group);
    }
    const retainedDraft = structuredClone(draft);
    disk.remote(remote);
    await expect(platform.persistAppData(draft)).rejects.toThrow('草稿冲突');
    expect(disk.saves).not.toHaveBeenCalled();
    expect(disk.read()).toEqual(remote);
    expect(draft).toEqual(retainedDraft);
    const refreshed = await platform.refreshAppData(() => draft);
    expect(refreshed.conflicts.length).toBeGreaterThan(0);
    await expect(platform.persistAppData(refreshed.data!)).rejects.toThrow('草稿冲突');
    expect(disk.read()).toEqual(remote);
  });
  it('retains successive queued local edits and reversals while rebasing CLI changes', async () => {
    native.enabled = true;
    const releases: (() => void)[] = [];
    const disk = store(() => new Promise<void>(resolve => releases.push(resolve)));
    const platform = await import('./platform');
    const draft = (await platform.loadAppData())!;
    const originalTitle = draft.websites[0].title;
    const remote = structuredClone(disk.read());
    remote.websites[1].description = 'CLI text';
    disk.remote(remote);
    draft.websites[0].title = 'First local edit';
    const first = platform.persistAppData(draft);
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(1));
    draft.websites[0].title = originalTitle;
    const second = platform.persistAppData(draft);
    releases[0](); await first;
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(2));
    releases[1]();
    const saved = await second;
    expect(saved.websites[0].title).toBe(originalTitle);
    expect(saved.websites[1].description).toBe('CLI text');
  });
  it('refreshes after pending writes and merges the latest live draft rather than an event-time copy', async () => {
    native.enabled = true;
    let release = () => {};
    const disk = store(() => new Promise<void>(resolve => { release = resolve; }));
    const platform = await import('./platform');
    let draft = (await platform.loadAppData())!;
    draft.settings.theme = 'dark';
    const write = platform.persistAppData(draft);
    await vi.waitFor(() => expect(disk.saves).toHaveBeenCalledTimes(1));
    const readsBefore = native.invoke.mock.calls.filter(([command]) => command === 'load_data').length;
    const refresh = platform.refreshAppData(() => draft);
    draft = structuredClone(draft);
    draft.settings.density = 'compact';
    await Promise.resolve();
    expect(native.invoke.mock.calls.filter(([command]) => command === 'load_data')).toHaveLength(readsBefore);
    release(); await write;
    const refreshed = await refresh;
    expect(refreshed.conflicts).toEqual([]);
    expect(refreshed.data?.settings).toMatchObject({ theme: 'dark', density: 'compact' });
  });
  it('opens browser links synchronously with opener isolation', async () => {
    const popup = { opener: {} };
    vi.mocked(window.open).mockReturnValue(popup as Window);
    const platform = await import('./platform');
    const task = platform.openWebsite('example.com');
    expect(window.open).toHaveBeenCalledWith('https://example.com/', '_blank');
    expect(popup.opener).toBeNull();
    await task;
  });
  it('advances the baseline between queued external refreshes without treating an earlier remote field as a local edit', async () => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    let draft = (await platform.loadAppData())!;
    draft.websites[0].title = 'Unsaved title';
    const firstRemote = structuredClone(disk.read());
    firstRemote.websites[0].description = 'First CLI description';
    let release: (() => void) | undefined;
    native.invoke.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ data: firstRemote, revision: '1' }); }));
    const first = platform.refreshAppData(() => draft).then(result => { draft = result.data!; return result; });
    await vi.waitFor(() => expect(release).toBeDefined());
    const second = platform.refreshAppData(() => draft);
    const secondRemote = structuredClone(disk.read());
    secondRemote.websites[0].description = 'Latest CLI description';
    disk.remote(secondRemote);
    release!(); await first;
    const result = await second;
    expect(result.conflicts).toEqual([]);
    expect(result.data?.websites[0]).toMatchObject({ title: 'Unsaved title', description: 'Latest CLI description' });
    await platform.persistAppData(result.data!);
    expect(disk.read().websites[0].title).toBe('Unsaved title');
  });
  it('rejects a CAS race without overwriting the CLI and can rebase the retained draft on retry', async () => {
    native.enabled = true;
    const disk = store();
    const platform = await import('./platform');
    const draft = (await platform.loadAppData())!;
    draft.websites[0].title = 'Retained local title';
    const handler = native.invoke.getMockImplementation()!;
    let race = true;
    native.invoke.mockImplementation((command, args) => {
      if (command === 'save_data' && race) {
        race = false;
        const remote = structuredClone(disk.read());
        remote.websites[0].description = 'CLI won the revision';
        disk.remote(remote);
      }
      return handler(command, args);
    });
    await expect(platform.persistAppData(draft)).rejects.toThrow('草稿已保留');
    expect(disk.read().websites[0].title).not.toBe('Retained local title');
    expect(disk.read().websites[0].description).toBe('CLI won the revision');
    await platform.persistAppData(draft);
    expect(disk.read().websites[0]).toMatchObject({ title: 'Retained local title', description: 'CLI won the revision' });
  });
  it('reports a blocked browser popup instead of counting the visit', async () => {
    vi.mocked(window.open).mockReturnValue(null);
    const platform = await import('./platform');
    await expect(platform.openWebsite('example.com')).rejects.toThrow('拦截了新窗口');
  });
});
