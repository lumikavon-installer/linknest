// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { AppData } from './lib/model';
import * as platform from './lib/platform';
import { createExampleData } from './test/fixtures';

// Exercise the real React tree, validation and state updates; replace only storage/OS I/O.
vi.mock('./lib/platform', () => ({
  loadAppData: vi.fn(), persistAppData: vi.fn(), isDesktop: vi.fn(),
  getStorageWarning: vi.fn(), dataLocation: vi.fn(), openWebsite: vi.fn(),
  exportBackup: vi.fn(), importBackup: vi.fn(),
  refreshAppData: vi.fn(), flushPendingSaves: vi.fn(),
  isDevBuild: vi.fn(() => false), toggleDevtools: vi.fn(),
}));

const copy = <T,>(value: T): T => structuredClone(value);
const keys = {
  category: 'text/linknest-category',
  group: 'text/linknest-group',
  site: 'text/linknest-site',
};
let stored: AppData;
const pendingSaves = new Set<Promise<AppData>>();

function fixture(): AppData {
  const seed = createExampleData();
  return {
    ...seed,
    categories: ['category-work', 'category-dev', 'category-design'].map(id => seed.categories.find(item => item.id === id)!),
    groups: seed.groups.filter(item => ['group-work-frequent', 'group-work-team', 'group-work-tools', 'group-dev-docs'].includes(item.id)),
    websites: seed.websites.filter(item => ['GitHub', 'Figma', 'Notion', '语雀', 'MDN Web Docs', 'React'].includes(item.title)),
  };
}

// jsdom has no native DataTransfer or DragEvent. This transports browser event data,
// without deciding which entities may move or computing any application ordering.
function dataTransfer() {
  const values = new Map<string, string>();
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    get types() { return [...values.keys()]; },
    setData: (type: string, value: string) => { values.set(type, value); },
    getData: (type: string) => values.get(type) ?? '',
    clearData: () => values.clear(),
    setDragImage: vi.fn(),
  };
}

function dispatchDrag(type: string, target: HTMLElement, transfer: ReturnType<typeof dataTransfer>, coordinates = { clientX: 120, clientY: 220 }) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...coordinates });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  fireEvent(target, event);
  return event;
}

function categoryRow(name: string): HTMLElement {
  const navigation = within(screen.getByRole('navigation', { name: '网站分类' }));
  return navigation.getByText(name, { exact: true }).closest<HTMLElement>('.category-row')!;
}

function groupTab(name: string): HTMLElement {
  return screen.getByRole('tab', { name: new RegExp(`^${name}`) }).closest<HTMLElement>('.group-tab')!;
}

function siteCard(name: string, selecting = false): HTMLElement {
  return screen.getByRole('button', { name: `${selecting ? '选择' : '打开'} ${name}` }).closest<HTMLElement>('.site-card')!;
}

async function flushSaves() {
  await act(async () => { await platform.flushPendingSaves(); });
}

async function openApp() {
  const app = render(<App />);
  await screen.findByRole('navigation', { name: '网站分类' });
  await flushSaves();
  return app;
}

async function chooseCategory(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(within(categoryRow(name)).getByText(name, { exact: true }));
}

async function drag(source: HTMLElement, target: HTMLElement, kind: keyof typeof keys, id: string,
  axis: 'horizontal' | 'vertical' = 'horizontal', position: 'before' | 'after' = 'after', accepted = true) {
  const transfer = dataTransfer();
  expect(source.draggable).toBe(true);
  dispatchDrag('dragstart', source, transfer);
  expect(transfer.getData(keys[kind])).toBe(id);
  const rectangle = vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
    x: 100, y: 200, left: 100, top: 200, width: 200, height: 100,
    right: 300, bottom: 300, toJSON: () => ({}),
  });
  // The unused axis points to the opposite half, so an axis mix-up is observable.
  const before = position === 'before';
  const coordinates = axis === 'horizontal'
    ? { clientX: before ? 120 : 280, clientY: before ? 280 : 220 }
    : { clientX: before ? 280 : 120, clientY: before ? 220 : 280 };
  dispatchDrag('dragenter', target, transfer, coordinates);
  const over = dispatchDrag('dragover', target, transfer, coordinates);
  if (accepted) expect(over.defaultPrevented).toBe(true);
  dispatchDrag('drop', target, transfer, coordinates);
  dispatchDrag('dragend', source, transfer, coordinates);
  rectangle.mockRestore();
  await flushSaves();
}

function websiteTitles(groupId: string) {
  return stored.websites.filter(site => site.groupId === groupId).map(site => site.title);
}

function visibleTitles() {
  return screen.getAllByRole('button', { name: /^打开 / }).map(button => button.getAttribute('aria-label')!.slice(3));
}

beforeEach(() => {
  vi.resetAllMocks();
  pendingSaves.clear();
  localStorage.clear();
  localStorage.setItem('linknest:defaults-cleaned:v1', '1');
  stored = fixture();
  vi.mocked(platform.isDesktop).mockReturnValue(false);
  vi.mocked(platform.loadAppData).mockImplementation(async () => copy(stored));
  vi.mocked(platform.persistAppData).mockImplementation(next => {
    const task = Promise.resolve().then(() => {
      stored = copy(next);
      return copy(next);
    });
    pendingSaves.add(task);
    void task.then(() => pendingSaves.delete(task));
    return task;
  });
  vi.mocked(platform.flushPendingSaves).mockImplementation(async () => {
    while (pendingSaves.size) await Promise.all([...pendingSaves]);
  });
  vi.mocked(platform.getStorageWarning).mockResolvedValue(null);
  vi.mocked(platform.dataLocation).mockResolvedValue('浏览器 localStorage');
  vi.mocked(platform.openWebsite).mockResolvedValue(undefined);
  vi.mocked(platform.exportBackup).mockResolvedValue(true);
  vi.mocked(platform.importBackup).mockResolvedValue(null);
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id));
});

afterEach(async () => {
  cleanup();
  await platform.flushPendingSaves();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
});

describe('HTML5 drag journeys through the application', () => {
  it('places categories, groups and grid/list cards on either side of the pointer, and restores saved order', async () => {
    const user = userEvent.setup();
    const app = await openApp();
    await drag(categoryRow('工作台'), categoryRow('开发技术'), 'category', 'category-work', 'vertical', 'after');
    expect(stored.categories.map(item => item.name)).toEqual(['开发技术', '工作台', '设计灵感']);
    await drag(categoryRow('工作台'), categoryRow('设计灵感'), 'category', 'category-work', 'vertical', 'before');
    expect(stored.categories.map(item => item.name)).toEqual(['开发技术', '工作台', '设计灵感']);
    await drag(categoryRow('设计灵感'), categoryRow('开发技术'), 'category', 'category-design', 'vertical', 'before');
    expect(stored.categories.map(item => item.name)).toEqual(['设计灵感', '开发技术', '工作台']);
    await drag(categoryRow('设计灵感'), categoryRow('开发技术'), 'category', 'category-design', 'vertical', 'after');
    expect(stored.categories.map(item => item.name)).toEqual(['开发技术', '设计灵感', '工作台']);

    await drag(groupTab('常用网站'), groupTab('协作办公'), 'group', 'group-work-frequent', 'horizontal', 'after');
    expect(stored.groups.filter(item => item.categoryId === 'category-work').map(item => item.name)).toEqual(['协作办公', '常用网站', '效率工具']);
    await drag(groupTab('常用网站'), groupTab('效率工具'), 'group', 'group-work-frequent', 'horizontal', 'before');
    expect(stored.groups.filter(item => item.categoryId === 'category-work').map(item => item.name)).toEqual(['协作办公', '常用网站', '效率工具']);
    await drag(groupTab('效率工具'), groupTab('协作办公'), 'group', 'group-work-tools', 'horizontal', 'before');
    expect(stored.groups.filter(item => item.categoryId === 'category-work').map(item => item.name)).toEqual(['效率工具', '协作办公', '常用网站']);
    await drag(groupTab('效率工具'), groupTab('协作办公'), 'group', 'group-work-tools', 'horizontal', 'after');
    expect(stored.groups.filter(item => item.categoryId === 'category-work').map(item => item.name)).toEqual(['协作办公', '效率工具', '常用网站']);
    await user.click(screen.getByRole('tab', { name: /^常用网站/ }));

    const unrelatedSites = copy(stored.websites.filter(site => site.groupId !== 'group-work-frequent'));
    await drag(siteCard('GitHub'), siteCard('Figma'), 'site', 'website-1', 'horizontal', 'after');
    expect(websiteTitles('group-work-frequent')).toEqual(['Figma', 'GitHub', 'Notion']);
    await drag(siteCard('GitHub'), siteCard('Notion'), 'site', 'website-1', 'horizontal', 'before');
    expect(websiteTitles('group-work-frequent')).toEqual(['Figma', 'GitHub', 'Notion']);
    await user.click(screen.getByRole('button', { name: '列表视图' }));
    await flushSaves();
    await drag(siteCard('Notion'), siteCard('Figma'), 'site', 'website-3', 'vertical', 'before');
    expect(websiteTitles('group-work-frequent')).toEqual(['Notion', 'Figma', 'GitHub']);
    await drag(siteCard('Notion'), siteCard('Figma'), 'site', 'website-3', 'vertical', 'after');
    expect(websiteTitles('group-work-frequent')).toEqual(['Figma', 'Notion', 'GitHub']);
    expect(stored.websites.filter(site => site.groupId !== 'group-work-frequent')).toEqual(unrelatedSites);

    app.unmount();
    await openApp();
    expect([...screen.getByRole('navigation', { name: '网站分类' }).querySelectorAll('.category-row .nav-label')].map(item => item.textContent)).toEqual(['开发技术', '设计灵感', '工作台']);
    await chooseCategory(user, '工作台');
    expect(screen.getAllByRole('tab').map(tab => tab.id)).toEqual(['group-tab-group-work-team', 'group-tab-group-work-tools', 'group-tab-group-work-frequent']);
    await user.click(screen.getByRole('tab', { name: /^常用网站/ }));
    expect(visibleTitles()).toEqual(['Figma', 'Notion', 'GitHub']);
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('moves a website to a sibling group or a category with one group, then browses that destination', async () => {
    const user = userEvent.setup();
    const app = await openApp();
    const originalGithub = copy(stored.websites.find(site => site.id === 'website-1')!);
    await drag(siteCard('GitHub'), groupTab('协作办公'), 'site', 'website-1');
    expect(stored.websites.find(site => site.id === 'website-1')).toMatchObject({
      id: originalGithub.id, title: originalGithub.title, url: originalGithub.url,
      description: originalGithub.description, tags: originalGithub.tags,
      favorite: originalGithub.favorite, groupId: 'group-work-team',
    });
    expect(screen.getByRole('tab', { name: /^协作办公/ }).getAttribute('aria-selected')).toBe('true');
    expect(visibleTitles()).toContain('GitHub');
    await user.click(screen.getByRole('tab', { name: /^常用网站/ }));
    expect(screen.queryByRole('button', { name: '打开 GitHub' })).toBeNull();
    await drag(siteCard('Notion'), categoryRow('开发技术'), 'site', 'website-3', 'vertical');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('开发技术');
    expect(screen.getByRole('tab', { name: /^技术文档/ }).getAttribute('aria-selected')).toBe('true');
    expect(stored.websites.find(site => site.id === 'website-3')?.groupId).toBe('group-dev-docs');
    expect(stored.websites.filter(site => site.id === 'website-3')).toHaveLength(1);
    app.unmount();
    await openApp();
    await chooseCategory(user, '开发技术');
    expect(screen.getByRole('button', { name: '打开 Notion' })).toBeTruthy();
  });

  it('cancels or selects a destination in a multi-group category and can create the first group in an empty category', async () => {
    const user = userEvent.setup();
    stored.groups.push({ ...stored.groups.find(item => item.id === 'group-dev-docs')!, id: 'group-dev-community', name: '技术社区' });
    await openApp();
    const before = copy(stored);
    await drag(siteCard('GitHub'), categoryRow('开发技术'), 'site', 'website-1', 'vertical');
    let chooser = within(screen.getByRole('dialog', { name: '移动网站' }));
    expect(chooser.getByRole('button', { name: '移动到 技术文档' })).toBeTruthy();
    expect(chooser.getByRole('button', { name: '移动到 技术社区' })).toBeTruthy();
    await user.click(chooser.getByRole('button', { name: '取消' }));
    await flushSaves();
    expect(stored).toEqual(before);
    expect(screen.getByRole('button', { name: '打开 GitHub' })).toBeTruthy();

    await drag(siteCard('GitHub'), categoryRow('开发技术'), 'site', 'website-1', 'vertical');
    chooser = within(screen.getByRole('dialog', { name: '移动网站' }));
    await user.click(chooser.getByRole('button', { name: '移动到 技术社区' }));
    await flushSaves();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(stored.websites.find(site => site.id === 'website-1')?.groupId).toBe('group-dev-community');
    expect(screen.getByRole('tab', { name: /^技术社区/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: '打开 GitHub' })).toBeTruthy();

    await chooseCategory(user, '工作台');
    await drag(siteCard('Notion'), categoryRow('设计灵感'), 'site', 'website-3', 'vertical');
    chooser = within(screen.getByRole('dialog', { name: '移动网站' }));
    expect(stored.groups.filter(item => item.categoryId === 'category-design')).toHaveLength(0);
    await user.click(chooser.getByRole('button', { name: '新建常用网站分组并移入' }));
    await flushSaves();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const groups = stored.groups.filter(item => item.categoryId === 'category-design');
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('常用网站');
    expect(stored.websites.find(site => site.id === 'website-3')?.groupId).toBe(groups[0].id);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('设计灵感');
    expect(screen.getByRole('button', { name: '打开 Notion' })).toBeTruthy();
  });

  it('moves a whole group across categories without changing its children and restores that hierarchy on reopening', async () => {
    const user = userEvent.setup();
    const app = await openApp();
    const originalSites = copy(stored.websites);
    await drag(groupTab('协作办公'), categoryRow('开发技术'), 'group', 'group-work-team', 'vertical');
    expect(stored.groups.find(item => item.id === 'group-work-team')?.categoryId).toBe('category-dev');
    expect(stored.websites).toEqual(originalSites);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('开发技术');
    expect(screen.getByRole('tab', { name: /^协作办公/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: '打开 语雀' })).toBeTruthy();
    app.unmount();
    await openApp();
    await chooseCategory(user, '工作台');
    expect(screen.queryByRole('tab', { name: /^协作办公/ })).toBeNull();
    await chooseCategory(user, '开发技术');
    await user.click(screen.getByRole('tab', { name: /^协作办公/ }));
    expect(screen.getByRole('button', { name: '打开 语雀' })).toBeTruthy();
    expect(stored.websites.find(site => site.title === '语雀')?.groupId).toBe('group-work-team');
  });

  it('rejects a duplicate destination URL with an error and preserves original contents and ordering', async () => {
    stored.websites.push({ ...stored.websites.find(site => site.id === 'website-1')!, id: 'website-duplicate', groupId: 'group-work-team', title: '团队 GitHub' });
    await openApp();
    const before = copy(stored);
    const savesBefore = vi.mocked(platform.persistAppData).mock.calls.length;
    await drag(siteCard('GitHub'), groupTab('协作办公'), 'site', 'website-1');
    expect.soft(stored).toEqual(before);
    expect.soft(platform.persistAppData).toHaveBeenCalledTimes(savesBefore);
    expect((await screen.findByRole('alert')).textContent).toMatch(/相同网址|重复/);
    expect(screen.getByRole('tab', { name: /^常用网站/ }).getAttribute('aria-selected')).toBe('true');
    expect(visibleTitles()).toEqual(['GitHub', 'Figma', 'Notion']);
  });

  it('transfers from name sorting, all/favorites/recent views and global search while refusing non-manual card reordering', async () => {
    const user = userEvent.setup();
    stored.websites.find(site => site.title === 'MDN Web Docs')!.lastVisitedAt = new Date().toISOString();
    await openApp();
    await user.selectOptions(screen.getByRole('combobox', { name: '网站排序方式' }), 'name');
    const originalOrder = copy(stored.websites);
    const savesBefore = vi.mocked(platform.persistAppData).mock.calls.length;
    await drag(siteCard('GitHub'), siteCard('Notion'), 'site', 'website-1', 'horizontal', 'after', false);
    expect(stored.websites).toEqual(originalOrder);
    expect(visibleTitles()).toEqual(['Figma', 'GitHub', 'Notion']);
    expect(platform.persistAppData).toHaveBeenCalledTimes(savesBefore);
    await drag(siteCard('GitHub'), groupTab('协作办公'), 'site', 'website-1');
    expect(stored.websites.find(site => site.id === 'website-1')?.groupId).toBe('group-work-team');
    expect(screen.getByRole('tab', { name: /^协作办公/ }).getAttribute('aria-selected')).toBe('true');

    const shortcuts = within(screen.getByRole('navigation', { name: '快捷访问' }));
    await user.click(shortcuts.getByText('全部网站', { exact: true }));
    await drag(siteCard('Figma'), categoryRow('开发技术'), 'site', 'website-2', 'vertical');
    expect(stored.websites.find(site => site.id === 'website-2')?.groupId).toBe('group-dev-docs');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('开发技术');
    await user.click(shortcuts.getByText('我的收藏', { exact: true }));
    await drag(siteCard('Notion'), categoryRow('开发技术'), 'site', 'website-3', 'vertical');
    expect(stored.websites.find(site => site.id === 'website-3')?.groupId).toBe('group-dev-docs');
    await user.click(shortcuts.getByText('最近访问', { exact: true }));
    await drag(siteCard('MDN Web Docs'), categoryRow('工作台'), 'site', 'website-29', 'vertical');
    await user.click(within(screen.getByRole('dialog', { name: '移动网站' })).getByRole('button', { name: '移动到 常用网站' }));
    await flushSaves();
    expect(stored.websites.find(site => site.id === 'website-29')?.groupId).toBe('group-work-frequent');
    expect(screen.getByRole('tab', { name: /^常用网站/ }).getAttribute('aria-selected')).toBe('true');

    const search = screen.getByRole('textbox', { name: '搜索所有网站' });
    await user.selectOptions(screen.getByRole('combobox', { name: '网站排序方式' }), 'manual');
    await user.type(search, '文档');
    expect(screen.queryByRole('tab')).toBeNull();
    const beforeSearchDrop = copy(stored.websites);
    const savesBeforeSearchDrop = vi.mocked(platform.persistAppData).mock.calls.length;
    await drag(siteCard('语雀'), siteCard('MDN Web Docs'), 'site', 'website-9', 'horizontal', 'after', false);
    expect(stored.websites).toEqual(beforeSearchDrop);
    expect(platform.persistAppData).toHaveBeenCalledTimes(savesBeforeSearchDrop);
    await drag(siteCard('语雀'), categoryRow('开发技术'), 'site', 'website-9', 'vertical');
    expect(stored.websites.find(site => site.id === 'website-9')?.groupId).toBe('group-dev-docs');
    expect((search as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('开发技术');
    expect(screen.getByRole('tab', { name: /^技术文档/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: '打开 语雀' })).toBeTruthy();
  });

  it('disables every drag source and ignores valid inbound drops during bulk selection', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: '批量选择' }));
    await user.click(screen.getByRole('checkbox', { name: '选择 GitHub' }));
    const before = copy(stored);
    for (const element of document.querySelectorAll<HTMLElement>('.category-row, .group-tab, .site-card')) {
      expect(element.draggable).toBe(false);
    }
    const sources: [HTMLElement, keyof typeof keys, string, HTMLElement][] = [
      [categoryRow('工作台'), 'category', 'category-work', categoryRow('开发技术')],
      [groupTab('常用网站'), 'group', 'group-work-frequent', groupTab('协作办公')],
      [siteCard('GitHub', true), 'site', 'website-1', siteCard('Notion', true)],
    ];
    for (const [source, kind, id, target] of sources) {
      expect(source.draggable).toBe(false);
      const transfer = dataTransfer();
      dispatchDrag('dragstart', source, transfer);
      expect(transfer.getData(keys[kind])).toBe('');
      // A payload may originate outside this disabled source; receiving it is also forbidden.
      transfer.setData(keys[kind], id);
      dispatchDrag('dragover', target, transfer);
      dispatchDrag('drop', target, transfer);
      dispatchDrag('dragend', source, transfer);
    }
    const inboundSite = dataTransfer();
    inboundSite.setData(keys.site, 'website-1');
    for (const target of [groupTab('协作办公'), categoryRow('开发技术')]) {
      dispatchDrag('dragover', target, inboundSite);
      dispatchDrag('drop', target, inboundSite);
    }
    await flushSaves();
    expect(stored).toEqual(before);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('已选 1 项')).toBeTruthy();
    expect(platform.openWebsite).not.toHaveBeenCalled();
  });
});
