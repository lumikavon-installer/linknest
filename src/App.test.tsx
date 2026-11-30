// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { createExampleData } from './test/fixtures';
import type { AppData } from './lib/model';
import * as platform from './lib/platform';

// Only the OS/browser persistence boundary is replaced. The actual application,
// forms, menus, validation, data transformations and React state are exercised.
vi.mock('./lib/platform', () => ({
  loadAppData: vi.fn(), persistAppData: vi.fn(), isDesktop: vi.fn(),
  getStorageWarning: vi.fn(), dataLocation: vi.fn(), openWebsite: vi.fn(),
  exportBackup: vi.fn(), importBackup: vi.fn(),
  refreshAppData: vi.fn(), flushPendingSaves: vi.fn(),
  isDevBuild: vi.fn(() => false), toggleDevtools: vi.fn(),
}));

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
let stored: AppData;

function fixture(): AppData {
  const seed = createExampleData();
  const categoryIds = ['category-work', 'category-dev'];
  const groupIds = ['group-work-frequent', 'group-work-team', 'group-dev-docs'];
  const siteTitles = ['GitHub', 'Notion', '语雀', 'MDN Web Docs'];
  return {
    ...seed,
    categories: seed.categories.filter(c => categoryIds.includes(c.id)),
    groups: seed.groups.filter(g => groupIds.includes(g.id)),
    websites: seed.websites.filter(s => siteTitles.includes(s.title)),
  };
}

async function openApp() {
  const result = render(<App />);
  await screen.findByRole('button', { name: '打开 GitHub' });
  return result;
}

async function chooseCategory(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(within(screen.getByRole('navigation', { name: '网站分类' })).getByText(name, { exact: true }));
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '数据与设置' }));
  return within(screen.getByRole('dialog', { name: '偏好设置' }));
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  localStorage.setItem('linknest:defaults-cleaned:v1', '1');
  stored = fixture();
  vi.mocked(platform.isDesktop).mockReturnValue(false);
  vi.mocked(platform.loadAppData).mockImplementation(async () => clone(stored));
  vi.mocked(platform.persistAppData).mockImplementation(async next => { stored = clone(next); return clone(next); });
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
});

describe('LinkNest application journeys', () => {
  it('starts with an empty collection and lets the user create the first category', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    vi.mocked(platform.loadAppData).mockResolvedValueOnce(null);
    render(<App />);
    await screen.findByRole('heading', { name: '从第一个分类开始' });
    expect(screen.queryByRole('button', { name: '打开 GitHub' })).toBeNull();
    expect(stored.categories).toHaveLength(0);
    expect(stored.groups).toHaveLength(0);
    expect(stored.websites).toHaveLength(0);
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: '新建分类' }));
    const editor = within(screen.getByRole('dialog', { name: '新建分类' }));
    await user.type(editor.getByLabelText(/分类名称/), '我的资料');
    await user.click(editor.getByRole('button', { name: '创建分类' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(stored.categories.map(item => item.name)).toEqual(['我的资料']);
    expect(stored.groups).toHaveLength(1);
  });

  it('selects only the current website results, supports keyboard checkboxes and clears old selections on navigation', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: '批量选择' }));
    const github = screen.getByRole('checkbox', { name: '选择 GitHub' });
    github.focus();
    await user.keyboard(' ');
    expect((github as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('已选 1 项')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '选择 GitHub' }));
    expect((github as HTMLInputElement).checked).toBe(false);
    expect(github.closest('article')?.getAttribute('draggable')).toBe('false');
    expect(platform.openWebsite).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /全选当前结果/ }));
    expect(screen.getByText('已选 2 项')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /取消全选/ }));
    expect(screen.getByText('已选 0 项')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: '选择 Notion' }));
    await user.type(screen.getByRole('textbox', { name: '搜索所有网站' }), 'GitHub');
    expect(screen.getByText('已选 0 项')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /全选当前结果/ }));
    expect(screen.getByText('已选 1 项')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.getByText('已选 0 项')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: '选择 GitHub' }));
    await user.click(screen.getByRole('tab', { name: /^协作办公/ }));
    expect(screen.getByText('已选 0 项')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '退出选择' }));
    expect(screen.queryByRole('checkbox', { name: /选择/ })).toBeNull();
  });

  it('confirms filtered bulk website deletion even with single-delete confirmation disabled, and saves once', async () => {
    const user = userEvent.setup();
    stored.settings.confirmBeforeDelete = false;
    await openApp();
    await user.click(screen.getByRole('button', { name: '列表视图' }));
    await user.type(screen.getByRole('textbox', { name: '搜索所有网站' }), '团队知识');
    await user.click(screen.getByRole('button', { name: '批量选择' }));
    await user.click(screen.getByRole('checkbox', { name: /全选当前结果/ }));
    const before = clone(stored);
    vi.mocked(platform.persistAppData).mockClear();
    await user.click(screen.getByRole('button', { name: '删除所选' }));
    let confirmation = within(screen.getByRole('dialog', { name: '删除所选 1 个网站？' }));
    expect(confirmation.getByText(/0 个分类、0 个分组和 1 个网站/)).toBeTruthy();
    await user.click(confirmation.getByRole('button', { name: '取消' }));
    expect(stored).toEqual(before);
    expect(screen.getByText('已选 1 项')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '删除所选' }));
    confirmation = within(screen.getByRole('dialog'));
    await user.click(confirmation.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(stored.websites.map(site => site.title)).toEqual(['GitHub', 'Notion', 'MDN Web Docs']));
    expect(platform.persistAppData).toHaveBeenCalledTimes(1);
    expect(screen.getByText('已选 0 项')).toBeTruthy();
  });

  it('preserves bulk deletion in memory after a failed save and retries the deletion', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: '批量选择' }));
    await user.click(screen.getByRole('checkbox', { name: /全选当前结果/ }));
    vi.mocked(platform.persistAppData).mockRejectedValueOnce(new Error('磁盘空间不足'));
    await user.click(screen.getByRole('button', { name: '删除所选' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认删除' }));
    const banner = await screen.findByRole('alert');
    expect(stored.websites).toHaveLength(4);
    expect(screen.queryByRole('checkbox', { name: '选择 GitHub' })).toBeNull();
    await user.click(within(banner).getByRole('button', { name: '重试保存' }));
    await waitFor(() => expect(stored.websites.map(site => site.title)).toEqual(['语雀', 'MDN Web Docs']));
    expect(platform.persistAppData).toHaveBeenCalledTimes(2);
  });

  it('bulk manages categories with accurate cascade counts, scoped selection and cancellable confirmation', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: '批量管理' }));
    let manager = within(screen.getByRole('dialog', { name: '批量管理' }));
    await user.click(manager.getByRole('checkbox', { name: '选择 开发技术' }));
    await user.type(manager.getByRole('textbox', { name: '筛选管理内容' }), '工作台');
    expect(manager.getByText('已选 0 项')).toBeTruthy();
    await user.click(manager.getByRole('checkbox', { name: /全选当前结果/ }));
    await user.click(manager.getByRole('button', { name: '删除所选' }));
    let confirmation = within(screen.getByRole('dialog', { name: '确认批量删除' }));
    expect(confirmation.getByText(/1 个分类、2 个分组和 3 个网站/)).toBeTruthy();
    await user.click(confirmation.getByRole('button', { name: '取消' }));
    manager = within(screen.getByRole('dialog', { name: '批量管理' }));
    expect(manager.getByText('已选 1 项')).toBeTruthy();
    await user.click(manager.getByRole('button', { name: '删除所选' }));
    confirmation = within(screen.getByRole('dialog', { name: '确认批量删除' }));
    await user.click(confirmation.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(stored.categories.map(item => item.id)).toEqual(['category-dev']));
    expect(stored.groups.map(item => item.id)).toEqual(['group-dev-docs']);
    expect(stored.websites.map(item => item.title)).toEqual(['MDN Web Docs']);
    expect(platform.persistAppData).toHaveBeenCalledTimes(1);
  });

  it('bulk deletes groups with their websites and clears selection when switching manager sections', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: '批量管理' }));
    const manager = within(screen.getByRole('dialog'));
    await user.click(manager.getByRole('checkbox', { name: /全选当前结果/ }));
    await user.click(manager.getByRole('button', { name: /^分组/ }));
    expect(manager.getByText('已选 0 项')).toBeTruthy();
    await user.type(manager.getByRole('textbox', { name: '筛选管理内容' }), '工作台');
    await user.click(manager.getByRole('checkbox', { name: /全选当前结果/ }));
    expect(manager.getByText('已选 2 项')).toBeTruthy();
    await user.click(manager.getByRole('button', { name: '删除所选' }));
    const confirmation = within(screen.getByRole('dialog'));
    expect(confirmation.getByText(/0 个分类、2 个分组和 3 个网站/)).toBeTruthy();
    await user.click(confirmation.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(stored.groups.map(item => item.id)).toEqual(['group-dev-docs']));
    expect(stored.categories).toHaveLength(2);
    expect(stored.websites.map(item => item.title)).toEqual(['MDN Web Docs']);
    expect(platform.persistAppData).toHaveBeenCalledTimes(1);
  });

  it('creates the category → group → website hierarchy and restores saved content on reopening', async () => {
    const user = userEvent.setup();
    const app = await openApp();

    await user.click(screen.getAllByRole('button', { name: '新建分类' })[0]);
    let editor = within(screen.getByRole('dialog', { name: '新建分类' }));
    await user.type(editor.getByLabelText(/分类名称/), '项目资料');
    await user.click(editor.getByRole('button', { name: '创建分类' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('tab', { name: /^常用网站/ }).getAttribute('aria-selected')).toBe('true');
    const category = stored.categories.find(c => c.name === '项目资料');
    expect(category).toBeDefined();
    expect(stored.groups.filter(g => g.categoryId === category!.id).map(g => g.name)).toEqual(['常用网站']);

    await user.click(screen.getByRole('button', { name: '新建分组' }));
    editor = within(screen.getByRole('dialog', { name: '新建分组' }));
    await user.type(editor.getByLabelText(/分组名称/), '入职培训');
    await user.click(editor.getByRole('button', { name: '创建分组' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('tab', { name: /^入职培训/ }).getAttribute('aria-selected')).toBe('true');

    await user.click(screen.getByRole('button', { name: '添加网站' }));
    editor = within(screen.getByRole('dialog', { name: '添加网站' }));
    await user.type(editor.getByLabelText(/网站名称/), '培训文档');
    await user.type(editor.getByLabelText(/网站地址/), 'example.com/handbook');
    await user.type(editor.getByLabelText(/一句话描述/), '新同事的日常操作指南');
    await user.type(editor.getByLabelText(/^标签/), '培训，工作');
    await user.click(editor.getByRole('checkbox', { name: '加入我的收藏' }));
    await user.click(editor.getByRole('button', { name: '添加网站' }));
    await screen.findByRole('button', { name: '打开 培训文档' });

    const site = stored.websites.find(s => s.title === '培训文档');
    expect(site?.url).toBe('https://example.com/handbook');
    expect(site?.tags).toEqual(['培训', '工作']);
    expect(site?.favorite).toBe(true);
    expect(stored.groups.find(g => g.id === site?.groupId)?.name).toBe('入职培训');

    app.unmount();
    await openApp();
    await chooseCategory(user, '项目资料');
    await user.click(screen.getByRole('tab', { name: /^入职培训/ }));
    expect(screen.getByRole('button', { name: '打开 培训文档' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消收藏 培训文档' })).toBeTruthy();
  });

  it('edits a website and moves it into a different category and group', async () => {
    const user = userEvent.setup();
    await openApp();
    const originalId = stored.websites.find(s => s.title === 'GitHub')!.id;
    await user.click(screen.getByRole('button', { name: 'GitHub 的更多操作' }));
    await user.click(screen.getByRole('menuitem', { name: '编辑 / 移动网站' }));
    const editor = within(screen.getByRole('dialog', { name: '编辑网站' }));
    await user.clear(editor.getByLabelText(/网站名称/));
    await user.type(editor.getByLabelText(/网站名称/), 'GitHub 团队仓库');
    await user.selectOptions(editor.getByLabelText('所属分类'), 'category-dev');
    await user.selectOptions(editor.getByLabelText('所属分组'), 'group-dev-docs');
    await user.click(editor.getByRole('button', { name: '保存修改' }));
    await screen.findByRole('button', { name: '打开 GitHub 团队仓库' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('开发技术');
    expect(stored.websites.find(s => s.id === originalId)?.groupId).toBe('group-dev-docs');
    expect(stored.websites.filter(s => s.id === originalId)).toHaveLength(1);
    await chooseCategory(user, '工作台');
    expect(screen.queryByRole('button', { name: '打开 GitHub 团队仓库' })).toBeNull();
  });

  it('filters favorites, searches globally across groups, and records only successful opens', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: '取消收藏 GitHub' }));
    await user.click(within(screen.getByRole('navigation', { name: '快捷访问' })).getByText('我的收藏'));
    expect(screen.queryByRole('button', { name: '打开 GitHub' })).toBeNull();
    expect(screen.getByRole('button', { name: '打开 Notion' })).toBeTruthy();

    await user.type(screen.getByRole('textbox', { name: '搜索所有网站' }), '团队知识');
    expect(screen.getByRole('button', { name: '打开 语雀' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开 Notion' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '清空搜索' }));

    vi.mocked(platform.openWebsite).mockRejectedValueOnce(new Error('默认浏览器启动失败'));
    await user.click(screen.getByRole('button', { name: '打开 Notion' }));
    await screen.findByRole('alert');
    expect(stored.websites.find(s => s.title === 'Notion')?.visitCount).toBe(0);
    await user.click(screen.getByRole('button', { name: '打开 Notion' }));
    await waitFor(() => expect(stored.websites.find(s => s.title === 'Notion')?.visitCount).toBe(1));
    expect(platform.openWebsite).toHaveBeenLastCalledWith('https://www.notion.so/');
    await user.click(within(screen.getByRole('navigation', { name: '快捷访问' })).getByText('最近访问'));
    expect(screen.getByRole('button', { name: '打开 Notion' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开 GitHub' })).toBeNull();
  });

  it('persists list view, dark theme and compact density through a new application mount', async () => {
    const user = userEvent.setup();
    const app = await openApp();
    await user.click(screen.getByRole('button', { name: '列表视图' }));
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe('true');
    const settings = await openSettings(user);
    await user.click(settings.getByRole('button', { name: '深色' }));
    await user.click(settings.getByRole('button', { name: '紧凑' }));
    await user.click(settings.getByRole('button', { name: '完成' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(stored.settings).toMatchObject({ view: 'list', theme: 'dark', density: 'compact' });
    app.unmount();
    await openApp();
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  });

  it('supports keyboard search, clearing the search and opening a focused website editor', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.keyboard('{Control>}k{/Control}');
    const search = screen.getByRole('textbox', { name: '搜索所有网站' });
    expect(document.activeElement).toBe(search);
    await user.keyboard('GitHub');
    expect(screen.getByRole('button', { name: '打开 GitHub' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开 Notion' })).toBeNull();
    await user.keyboard('{Escape}');
    expect((search as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: '打开 Notion' })).toBeTruthy();
    await user.keyboard('{Control>}n{/Control}');
    const editor = within(screen.getByRole('dialog', { name: '添加网站' }));
    await waitFor(() => expect(document.activeElement).toBe(editor.getByLabelText(/网站名称/)));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens an independent Ctrl/Cmd P search, selects with arrows, opens with Enter and restores focus on Escape', async () => {
    const user = userEvent.setup();
    const mdn = stored.websites.find(site => site.title === 'MDN Web Docs')!;
    mdn.tags = ['跨分类标签'];
    mdn.description = '浏览器接口手册';
    await openApp();
    const mainSearch = screen.getByRole('textbox', { name: '搜索所有网站' });
    await user.type(mainSearch, 'Notion');
    await user.keyboard('{Control>}p{/Control}');
    let quick = within(screen.getByRole('dialog', { name: '快速打开网站' }));
    let search = quick.getByRole('combobox', { name: '快速搜索网站' });
    await waitFor(() => expect(document.activeElement).toBe(search));
    const options = quick.getAllByRole('option');
    expect(options[0].getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowDown}');
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    expect(search.getAttribute('aria-activedescendant')).toBe(options[1].id);
    await user.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(platform.openWebsite).toHaveBeenCalledWith('https://github.com/');
    expect((mainSearch as HTMLInputElement).value).toBe('Notion');
    await waitFor(() => expect(document.activeElement).toBe(mainSearch));
    await user.keyboard('{Meta>}p{/Meta}');
    quick = within(screen.getByRole('dialog', { name: '快速打开网站' }));
    search = quick.getByRole('combobox');
    await waitFor(() => expect(document.activeElement).toBe(search));
    for (const term of ['MDN', new URL(mdn.url).hostname, '跨分类标签', '浏览器接口手册']) {
      await user.clear(search);
      await user.type(search, term);
      expect(quick.getAllByRole('option')).toHaveLength(1);
      expect(quick.getByRole('option').textContent).toContain('MDN Web Docs');
      expect(quick.getByRole('option').textContent).toContain('开发技术');
    }
    await user.clear(search);
    await user.type(search, '找不到的网站');
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    expect(platform.openWebsite).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((mainSearch as HTMLInputElement).value).toBe('Notion');
    await waitFor(() => expect(document.activeElement).toBe(mainSearch));
  });

  it('navigates all preference panels using horizontal tabs, arrows, Home and End', async () => {
    const user = userEvent.setup();
    await openApp();
    const settings = await openSettings(user);
    const tabs = settings.getByRole('tablist', { name: '偏好设置面板' });
    expect(tabs.getAttribute('aria-orientation')).toBe('horizontal');
    expect(within(tabs).getAllByRole('tab')).toHaveLength(5);
    const appearance = settings.getByRole('tab', { name: '外观与显示' });
    await waitFor(() => expect(document.activeElement).toBe(appearance));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(settings.getByRole('tab', { name: '启动与托盘' }));
    expect(settings.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('settings-tab-startup');
    await user.keyboard('{End}');
    expect(settings.getByRole('tab', { name: '数据同步' }).getAttribute('aria-selected')).toBe('true');
    expect(settings.getByText(/浏览器预览不连接同步管理器/)).toBeTruthy();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(appearance);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(settings.getByRole('tab', { name: '数据同步' }));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(appearance);
    await user.click(settings.getByRole('tab', { name: '快捷键' }));
    expect(settings.getByRole('tabpanel').textContent).toContain('快速搜索并打开网站');
  });

  it('requires confirmation before deleting a category and removes its whole hierarchy', async () => {
    const user = userEvent.setup();
    await openApp();
    const original = clone(stored);
    await user.click(screen.getByRole('button', { name: '工作台 分类操作' }));
    await user.click(screen.getByRole('menuitem', { name: '删除分类' }));
    let confirmation = within(screen.getByRole('dialog', { name: '删除分类「工作台」？' }));
    expect(confirmation.getByText(/2 个分组和 3 个网站/)).toBeTruthy();
    await user.click(confirmation.getByRole('button', { name: '取消' }));
    expect(stored).toEqual(original);

    await user.click(screen.getByRole('button', { name: '工作台 分类操作' }));
    await user.click(screen.getByRole('menuitem', { name: '删除分类' }));
    confirmation = within(screen.getByRole('dialog', { name: '删除分类「工作台」？' }));
    await user.click(confirmation.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('button', { name: '打开 MDN Web Docs' });
    expect(stored.categories.map(c => c.id)).toEqual(['category-dev']);
    expect(stored.groups.map(g => g.id)).toEqual(['group-dev-docs']);
    expect(stored.websites.map(s => s.title)).toEqual(['MDN Web Docs']);
  });

  it('keeps the editor open for unsafe URLs and duplicate URLs without writing invalid data', async () => {
    const user = userEvent.setup();
    await openApp();
    const original = clone(stored);
    await user.click(screen.getByRole('button', { name: '添加网站' }));
    const editor = within(screen.getByRole('dialog', { name: '添加网站' }));
    await user.type(editor.getByLabelText(/网站名称/), '测试链接');
    await user.type(editor.getByLabelText(/网站地址/), 'javascript:alert(1)');
    await user.click(editor.getByRole('button', { name: '添加网站' }));
    expect(editor.getByRole('alert').textContent).toMatch(/HTTP|网址/i);
    expect(stored).toEqual(original);
    expect(platform.openWebsite).not.toHaveBeenCalled();

    await user.clear(editor.getByLabelText(/网站地址/));
    await user.type(editor.getByLabelText(/网站地址/), 'github.com');
    await user.click(editor.getByRole('button', { name: '添加网站' }));
    expect(editor.getByRole('alert').textContent).toContain('相同网址');
    expect(stored).toEqual(original);
    expect(screen.getByRole('dialog', { name: '添加网站' })).toBeTruthy();
  });

  it('shows a persistence failure and retries the current in-memory changes', async () => {
    const user = userEvent.setup();
    await openApp();
    vi.mocked(platform.persistAppData).mockRejectedValueOnce(new Error('磁盘空间不足'));
    await user.click(screen.getByRole('button', { name: '取消收藏 GitHub' }));
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('更改暂未保存到本机');
    expect(banner.textContent).toContain('磁盘空间不足');
    expect(stored.websites.find(s => s.title === 'GitHub')?.favorite).toBe(true);
    await user.click(within(banner).getByRole('button', { name: '重试保存' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(stored.websites.find(s => s.title === 'GitHub')?.favorite).toBe(false);
    expect(platform.persistAppData).toHaveBeenCalledTimes(2);
  });

  it('does not silently replace unreadable user data with the starter collection', async () => {
    vi.mocked(platform.loadAppData).mockRejectedValueOnce(new Error('本机数据和备份均无法解析'));
    render(<App />);
    expect(await screen.findByRole('heading', { name: '暂时无法读取导航数据' })).toBeTruthy();
    expect(screen.getByText('本机数据和备份均无法解析')).toBeTruthy();
    expect(platform.persistAppData).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '打开 GitHub' })).toBeNull();
  });

  it('merges an imported backup and gates a full replacement behind explicit confirmation', async () => {
    const user = userEvent.setup();
    await openApp();
    const backup: AppData = {
      ...fixture(),
      categories: [{ ...stored.categories[0], name: '备份资料' }],
      groups: [clone(stored.groups[0])],
      websites: [{ ...stored.websites[0], title: '备份 GitHub' }],
      settings: { ...stored.settings, theme: 'dark' },
    };
    vi.mocked(platform.importBackup).mockResolvedValue(clone(backup));
    let settings = await openSettings(user);
    await user.click(settings.getByRole('tab', { name: '数据与备份' }));
    await user.click(settings.getByRole('button', { name: '从备份导入' }));
    let importer = within(await screen.findByRole('dialog', { name: '导入导航备份' }));
    await user.click(importer.getByRole('button', { name: '确认导入' }));
    await screen.findByRole('button', { name: '打开 备份 GitHub' });
    expect(stored.categories).toHaveLength(3);
    expect(stored.websites).toHaveLength(5);
    expect(stored.settings.theme).toBe('light');
    const importedCategory = stored.categories.find(c => c.name === '备份资料')!;
    expect(importedCategory.id).not.toBe(backup.categories[0].id);

    settings = await openSettings(user);
    await user.click(settings.getByRole('tab', { name: '数据与备份' }));
    await user.click(settings.getByRole('button', { name: '从备份导入' }));
    importer = within(await screen.findByRole('dialog', { name: '导入导航备份' }));
    await user.click(importer.getByRole('radio', { name: /替换全部数据/ }));
    expect((importer.getByRole('button', { name: '确认导入' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(importer.getByRole('checkbox', { name: '我确认用备份替换当前全部数据' }));
    await user.click(importer.getByRole('button', { name: '确认导入' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(stored).toEqual(backup);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.queryByRole('button', { name: '打开 Notion' })).toBeNull();
  });
});
