# 验证记录

当前版本：1.3.1。记录日期：2026-11-17。

## 1.3.1 LINK 文字图标统一

- 统一矢量源为 `src-tauri/icons/icon.svg`，用几何轮廓直接绘制两行 LINK 字母，不依赖系统字体。前端所有应用标识及 favicon 直接引用该源，标题栏和保存状态栏均已接入。
- `npm run icons:generate` 生成 8 份 PNG、ICO、ICNS；`npm run icons:check` 逐字节检查生成结果通过。ICO 包含 16/20/24/32/40/48/64/96/128/256 共 10 个尺寸，ICNS 可由 Pillow 正常解码。
- 浅色/深色背景下检查 16～64 像素辨识度，预览位于 `%LOCALAPPDATA%\Temp\opencode\linknest-link-icons.png`。
- 123 项前端测试、TypeScript、生产及单文件预览构建通过。独立浏览器实际 `file://` 检查中，3 处应用标识均加载成功且来源相同；保存状态栏已使用 LINK，favicon 和界面图片均以 data URI 内联，页面无脚本错误。
- Windows 安装与卸载图标均在 NSIS 配置中指定 `icons/icon.ico`；窗口/任务栏与托盘沿用同一个 Tauri 默认应用图标。

Windows 正式构建与 NSIS 安装通过，生成 `LinkNest_1.3.1_x64-setup.exe`，约 2.25 MiB；发布版隔离 RPC 验收通过（`ln-17c22b3d`）。安装器生成的 NSIS 脚本中，INSTALLERICON 和 UNINSTALLERICON 均指向同一 `icons/icon.ico`。

使用 Windows 原生图标 API 提取安装后的应用、安装器、卸载器及运行中主窗口的 32 像素图标，在黑/白背景合成后与 LINK ICO 对应尺寸逐像素比较，四者最大误差均为 0。结果保存在 `%LOCALAPPDATA%\Temp\opencode\linknest-131-icons/verification.json`。原生 WebView2 内 4 处应用标识均成功加载、来源相同，标题栏/保存状态栏/favicon 已确认；截图为 `linknest-131-native.png`。

更新前后正式导航字节 SHA-256 保持 `308EDB44371B799FFBF3E960886FE01A15907147843013EFB9FDEA8139C3432F`，清理前备份和自启动注册未变化；偏好与导航同步仍已注册并启用。最新升级备份为 `linknest-pre-131-20261117-020340`，安装记录为 `linknest-131-installed.json`。检查后已正常重启应用并移除临时本机 WebView2 验证参数，应用及全局 CLI 均为 1.3.1。

安装包 SHA-256：`EA55F63704BDECDCBA7B9598AC03335700EC78E025FC5B67493C5E7EC982C9C5`。此次未创建提交、tag 或远端 Release。

## 1.3.0 拖动排序与跨层转移

- 123 项前端测试通过，其中 7 条新增 React 整旅程覆盖分类/分组/网站的双向插入排序、卡片/列表、保存后重挂载、同分类跨组/跨分类移动、多组分类选择及取消、空分类创建分组、整组移动并保留子项、重复 URL 拒绝、搜索/收藏/最近访问/名称排序下转移、批量选择禁拖。
- TypeScript、Vite 生产与单文件预览构建通过，npm/Tauri/Rust/CLI 版本均为 1.3.0，`git diff --check` 通过。
- 独立浏览器 session 中实际执行分类/分组/网站拖动、网站转移至分组标签、多组分类目标选择、分组跨分类和左侧展开分组的 drop；网站总数、收藏及父子关系保持正确，拖动结束后提示清除。
- Windows 原生验收使用 Tauri 完整调试构建、隔离导航/socket/管理器目录，并仅为该临时 WebView2 开启本机 CDP。通过实际界面拖动网站跨组/跨分类、整组跨分类、列表排序；CLI 再读取磁盘核对 43 条网站完整、目的分类/分组正确、收藏保留、顺序已保存。关闭窗口前完成保存，临时应用正常退出。
- 原生测试夹具位于 `%LOCALAPPDATA%\Temp\opencode\ln-drag-df0713d6`，结果为 `drag-verification.json`；截图位于 `linknest-130-ui`。升级前最新正式导航与完整 CLI 导出保存在 `linknest-pre-130-20261117-001725`。

拖动仅操作现有导航，按当前数据重新解析源/目标 ID。移动与排序使用一次原有 commit/保存，同步仍通过既有 navigation 项；没有修改同步标识或清理标记。HTML5 原生拖动以桌面鼠标操作为验收范围。

Windows 正式打包通过：`npm run build:windows -- -- --locked`，生成 `LinkNest_1.3.0_x64-setup.exe`，约 2.25 MiB。发布版 RPC 验收通过；窗口回归首轮重启位置断言遇到最小化窗口矩形，未修改产品代码，复核全部窗口行为通过（`ln-window-oznocq90`）。

NSIS `/S /UPDATE` 本机更新成功，应用、安装注册与全局 CLI 均为 1.3.0，重复启动仅保留原实例。正式导航 JSON 升级前后 SHA-256 均为 `308EDB44371B799FFBF3E960886FE01A15907147843013EFB9FDEA8139C3432F`，原有 2 分类、2 分组、3 网站完整保留；清理前备份与自启动注册未变化。偏好与导航同步项均已注册，enabled/auto_sync 保持 true。结果记录在 `%LOCALAPPDATA%\Temp\opencode\linknest-130-installed.json`。

安装包 SHA-256：`18A36CA4C66466EBA21243FA2D1A93F116C05FAE70A00321225A362E4A8CA3E9`。此次未创建提交、tag 或远端 Release。

## 1.2.0 批量管理、默认清理与导航同步

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| 前端自动化测试 | 116 项通过 | 批量选择与筛选、取消/确认、级联数量、确认期间外部变更、保存失败重试、空白首启、保守迁移、双同步项与部分自动参与 |
| TypeScript、生产与单文件预览构建 | 通过 | `npm run build`、`npm run build:preview` |
| Windows 原生 Rust 测试 | 39 项通过 | 存储、迁移与备份、导航图校验、两层 CAS、本机设置保留及双注册回调 |
| SDK 测试 | Windows / WSL 各 3 项通过 | 私有端点、重注册保留选择、初始版本与导入时间戳；Unix 深路径 socket 回退 |
| 真实 AF_UNIX 集成 | 3 项通过，包含在 39 项内 | 两配置注册、HTTP GET/PUT、更新/清空完整导航、摘要冲突与 apply 前并发保存、app 级操作作用域、导入时间无回声 |
| 浏览器实测 | 通过 | 独立 agent-browser session，实际 `file://` 首启为空、两网站删除取消/确认、分类 1/分组 3/网站 6 级联，390×844 无横向溢出；页面无脚本错误 |
| 浏览器默认内容迁移 | 通过 | 43 个示例中保留 1 个带访问记录的网站及必要祖先，完整 43 条备份与一次性标记正确 |
| Windows 实际 RPC | 通过 | 隔离应用、导航与管理器目录；CRUD、搜索、CAS、导入导出、级联保护、偏好与双项状态 |
| Windows 窗口回归 | 通过 | 单实例、Alt+Shift+B、隐藏/显示、最小化恢复、普通边界与最大化重启恢复、静默启动和托盘、屏幕工作区修正 |
| 原生启动迁移 | 通过 | 使用当前导航的隔离副本：43 条清理为 3 条已访问网站、2 分类与 2 分组；清理前备份字节相同，settings 与正式自启动注册不变 |
| 版本与格式 | 通过 | npm、Tauri、Rust 与 CLI 均为 1.2.0，Rust fmt 与 `git diff --check` |
| Windows 正式打包 | 通过 | `npm run build:windows -- -- --locked`，NSIS `LinkNest_1.2.0_x64-setup.exe`，约 2.24 MiB，含独立 CLI |
| Windows 发布版验收与更新 | 通过 | 发布版完整 RPC/窗口回归；NSIS `/S /UPDATE` 更新后注册版本 1.2.0，应用与全局 CLI 版本正确，重复启动仅保留原实例，窗口标题“我的导航 LinkNest” |
| 正式数据迁移与同步注册 | 通过 | 43 网站清理为 3 网站、2 分类、2 分组；原始字节完整备份、settings 与自启动保留；真实管理器中的 preferences/navigation 均以“我的导航”注册，enabled/auto_sync 为 true |

同步集成夹具使用真实本机 AF_UNIX 与生产 adapter/SDK，但管理器返回合成状态，只核验注册、回调与操作作用域；不等同于真实 Git/加密远端上传验收。导航作为一个完整同步项按时间选择版本，单项上限为 1 MiB，超限报错而不截断。

全部临时应用同时设置 `LINKNEST_DATA_DIR`、`LINKNEST_SOCKET` 与 `LINKNEST_SYNC_MANAGER_DIR`；隔离应用跳过系统自启动注册。原生 UI 验收必须通过 `npm run tauri -- build --debug --no-bundle -- --locked` 生成嵌入前端的程序，直接 `cargo build` 的开发配置不能替代此结果。

浏览器截图保存在 `%LOCALAPPDATA%\Temp\opencode\linknest-120-ui`。最新升级前原始数据及 CLI 导出保存在 `%LOCALAPPDATA%\Temp\opencode\linknest-pre-120-20261116-221716`；隔离迁移证据为 `ln-migration-929edffc/verification.json`，窗口回归证据目录为 `ln-window-_pd6wbmi`。

正式数据的清理备份为 `%APPDATA%\com.linknest.desktop\navigation.before-default-cleanup.json`。发布版 RPC 证据目录为 `ln-fe2dd6ab`，窗口回归为 `ln-window-9ku1hrcr`，完整本机安装检查结果保存在 `%LOCALAPPDATA%\Temp\opencode\linknest-120-installed.json`。SDK 的同步成功时间可能来自应用级历史记录，不能据此断言新导航项已上传远端；本次未执行跨设备或真实 Git/加密远端验收。

安装包 SHA-256：`B89A41907EACE6A97037C9178591A10835476993E2FD3FBB1419BB4C93D009BF`。此次未创建提交、tag 或远端 Release。

## 1.1.1 窗口行为验收

- 前端 74 项测试、TypeScript 与 Vite 构建通过。
- Rust 26 项测试通过，新增正常边界保留、负坐标显示器、超出屏幕和工作区尺寸约束三个用例。
- Windows 实际窗口验收使用临时导航目录和独立 socket，通过 `scripts/verify-window-state.py` 检查重复启动退出新进程并激活已有窗口、自定义大小位置的隐藏和重启恢复、最小化恢复、最大化后最小化再重启的还原边界、关闭到托盘、静默启动和超出屏幕的保存状态。
- 窗口状态单独保存在 `.window-state.json`，正常边界与最大化标志分开记录；隐藏和退出时使用临时文件原子替换。
- Windows 的移动和缩放回调读取原生最小化、最大化标志，首次显示普通窗口后再应用保存的最大化状态，以保留正确的还原位置。
- 最终 Windows 发布构建与 NSIS 安装通过，发布版完整窗口验收通过。安装后确认仅一个应用实例，默认数据目录、窗口状态文件及全局 CLI 正常；原有导航文件哈希未变化（6 个分类、16 个分组、43 个网站）。

复核命令（Windows，执行前先正常退出已运行的 LinkNest）：

```powershell
npm run tauri -- build --debug --no-bundle -- --locked
python scripts/verify-window-state.py src-tauri/target/debug/linknest.exe cli/target/release/linknest-cli.exe
```

## 1.1.0 已执行

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| 前端自动化测试 | 74 项通过 | 模型、保存队列、Ctrl/⌘+P、水平标签页、共享同步状态、CLI 并发合并及编辑草稿保护 |
| TypeScript 与 Vite 生产构建 | 通过 | 供 Tauri 加载的前端产物 |
| Windows 原生测试 | 23 项通过 | 存储、同步 adapter、socket 往返、CRUD、CAS、级联删除、过期端点及查询只读 |
| 同步桥与端点测试 | Windows / WSL 各通过 2 项 | 离线后恢复注册并保留开关；Windows 共享 ACL 拒绝；Unix 深路径短 socket 回退 |
| 独立 CLI 编译 | Windows / WSL 通过 | CLI 不链接 Tauri GUI；WSL 使用 Rust 1.90 |
| WSL CLI 黑盒验收 | 通过 | 真实 AF_UNIX fixture：查询、CAS 参数、错误退出码、删除版本检查 |
| npm / Tauri / Rust / CLI 版本一致性 | 通过 | 应用与两个锁文件中的版本均为 1.1.0 |
| Windows NSIS 构建 | 通过 | 生成约 2.21 MiB 的安装包，包含独立 CLI 与 SDK 许可证 |
| 真实应用隔离 RPC 验收 | 通过 | 查询、CRUD、搜索、CAS 冲突、导出/导入、级联删除保护、偏好更新与同步状态 |
| Windows 原生界面检查 | 通过 | 实际 WebView2 中 Ctrl+P 弹窗、五个水平标签页、同步面板与主界面状态显示 |

自动化 RPC 验收使用临时目录和合成数据，日常导航 JSON 的哈希保持不变。本机管理器检查结果为未运行，离线状态不阻止使用导航；在线后的注册重试由临时管理器用例验证。当前会话未连接 aibrowser，视觉检查通过实际 Windows 原生窗口完成。

## 1.0.0 历史记录

以下记录来自 2026-11-10 / 11-11，保留当时的结果及验收边界。

### 已执行

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| TypeScript 类型检查 | 通过 | 应用、组件、数据模型、平台桥接和测试 |
| Vite 生产构建 | 通过 | 生成供 Tauri 加载的 dist 前端产物 |
| Vite 单文件构建 | 通过 | 生成内含脚本、样式和图标的 preview/index.html |
| 模型测试 | 24 项通过 | URL、备份格式、ID/引用、级联删除、搜索、排序、合并、快捷键字段迁移等 |
| 存储测试 | 13 项通过 | 保存队列、错误重试、损坏保护、另一窗口冲突、关闭前等待、被拦截弹窗 |
| React DOM 集成测试 | 10 项通过 | 三层管理及主要用户操作链 |
| 真实浏览器页面回归 | 通过 | Chrome 146 + agent-browser：分类、全部网站、收藏、最近访问、全局搜索、偏好设置、编辑表单、数据弹窗；1280×800 与 390×844 |
| Rust 单元测试 | 16 项通过 | 模型校验、原子保存、损坏恢复、备份保留、旧数据原生设置默认值、快捷键字段迁移（`cargo test`，rustc 1.92） |
| Tauri 原生窗口 | 通过 | Windows 11 + WebView2 157 + MSVC BuildTools；窗口渲染、原生保存到 `%APPDATA%\com.linknest.desktop\navigation.json` |
| 窗口、托盘与自启动 | 通过 | 自定义无边框标题栏、最小化/最大化/关闭、关闭到托盘、静默启动、托盘显示/隐藏/退出事件、开机自启动注册与注销 |
| 全局快捷键 | 通过 | 默认 `Alt+Shift+B` 由 Rust 注册为系统级热键（启动后检测到该组合被应用占用）；设置页录制期间暂停注册并在结束后恢复 |
| DevTools 入口 | 通过 | 开发模式标题栏按钮可开关 WebView2 DevTools；发布构建移除入口 |
| CSS 解析 | 通过 | PostCSS 语法检查及静态类名核对 |
| Tauri 配置 | 通过 | CLI 2.12.4 配置 schema；基础与 Windows/macOS/Linux 合并配置 |
| 图标 | 通过 | PNG、ICO、ICNS 文件格式 |
| Tauri 环境探测 | 通过 | 前端、插件与原生构建依赖均可用 |

前端自动化测试合计 **53 项通过**。React DOM 测试在 jsdom 中运行，mock 的是操作系统和存储 I/O 边界，实际页面、表单、菜单和数据模型都参与测试。真实浏览器回归覆盖页面交互、响应式布局、键盘焦点、控制台和 axe 无障碍检查；它不等同于真实 Tauri WebView/原生集成验收。

### React DOM 操作链

1. 创建分类，自动建立默认分组，继续创建分组与网站；再次挂载后恢复保存的内容。
2. 编辑网站并跨分类/分组移动。
3. 收藏、筛选和跨分组搜索。
4. 成功打开网站后记录访问，打开失败不增加访问次数。
5. 列表、深色和紧凑设置保存并恢复。
6. Ctrl K、Esc、Ctrl N，以及编辑器输入焦点。
7. 删除分类的取消/确认及级联删除。
8. 危险网址、重复网址校验及表单保留。
9. 保存失败后显示提示并重试；损坏数据不被初始内容覆盖。
10. 导入备份合并，以及替换全部数据前的勾选确认。

### 当时未执行及原因

- **macOS / Linux 原生编译**：本轮只在 Windows 11 上运行了 Tauri；macOS/Linux 的 WebKitGTK、rsvg2 依赖与打包未验证。
- **Windows 安装包构建、安装卸载、签名/公证**：`cargo test` 与 `desktop:dev` 已通过，但 `npm run build:windows` 的 NSIS 打包与安装流程尚未执行。源码包中没有伪装的可执行文件。
- **原生文件对话框与系统级拖拽手感**：已运行真实 Tauri 窗口并确认原生保存写入 `%APPDATA%\com.linknest.desktop\navigation.json`；导出/导入的系统文件选择器、单实例聚焦、关闭前等待和真实鼠标拖拽仍建议在目标机器手动过一遍。
- **大规模性能与故障注入**：没有执行 20,000 个网站规模测试或真实断电测试；数量上限仅用于异常数据保护。

### 原生窗口实测记录

2026-11-11 在 Windows 11（WebView2 157，MSVC BuildTools，rustc 1.92，150% 显示缩放）运行 `npm run desktop:dev`：

- 首次编译 368 个 crate 约 2 分 34 秒；窗口成功创建并渲染完整界面。
- 原生保存已写入 `%APPDATA%\com.linknest.desktop\navigation.json` 与 `navigation.backup.json`（各约 24 KB）。
- 该环境下发现并修复两个只在真实 WebView2 暴露的问题：分组标签条向右溢出 3px 时，WebView2 会画出带箭头的原生横向滚动条并侵占下划线高度；默认 1280×840 逻辑窗口在 150%/200% 缩放下超出物理屏幕。现分别改为隐藏标签条滚动条、在 `setup` 中按显示器工作区收窄窗口，并把最小尺寸下调到 720×560 以适配窄屏。

### 在目标电脑复核

准备官方依赖后运行：

```bash
npm ci
npm test
npm run build
npm run desktop:dev
```

另外在 `src-tauri` 下执行 `cargo test`、`cargo check`。`Cargo.lock` 已在首次原生构建时生成，应一并保留。

建议以临时测试收藏完成一次：新增分类/分组/网站、拖拽与菜单排序、打开网址、导出/导入 JSON、保存后重启、快速修改后关闭、重复启动聚焦、Windows 安装及卸载。正式收藏导入前先保留原备份。
