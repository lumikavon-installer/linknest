# 我的导航 LinkNest：桌面端构建与本地数据

本目录使用 Tauri 2、Rust 和系统 WebView 构建本地桌面应用。网站始终通过系统默认浏览器打开，主窗口用于管理收藏。

## 1. 开发环境

在项目根目录执行前端命令，在 `src-tauri` 目录执行 Cargo 命令。

| 平台 | 需要准备的环境 | 默认安装包 |
| --- | --- | --- |
| Windows 10/11 | Node.js 22 或更新的 LTS、Rust stable（不低于 1.90，MSVC 工具链）、Visual Studio C++ Build Tools、WebView2 Runtime | NSIS `.exe` |
| macOS | Node.js、Rust stable、Xcode Command Line Tools | `.app`、`.dmg` |
| Linux | Node.js、Rust stable、C/C++ 编译环境、WebKitGTK 4.1 和 Tauri 官方所列发行版依赖 | `.deb`、`.AppImage` |

首次构建需要联网下载 npm/Cargo 依赖和打包工具。最终应用管理本地数据时不需要网络；访问网站当然需要相应网络连接。

官方安装要求：[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)。各平台安装包需在对应操作系统构建；此源码包不包含经过签名或公证的安装程序。

```bash
npm ci
npm run tauri dev
```

构建当前平台的发布包：

```bash
npm run tauri build
```

安装包默认出现在 `src-tauri/target/release/bundle/`。`tauri.windows.conf.json`、`tauri.macos.conf.json`、`tauri.linux.conf.json` 按构建平台自动合并。Windows 默认只生成 NSIS，避免依赖额外的 MSI/WiX 流程。

首次可联网构建后，应将 Cargo 生成的 `src-tauri/Cargo.lock` 纳入版本控制，并在 CI 使用 `--locked`；本次 Windows 构建已生成并验证该锁文件。

## 2. 数据位置

应用标识是 `com.linknest.desktop`，主数据文件为 Tauri `app_data_dir()` 下的 `navigation.json`。实际位置可通过设置界面查看，或调用 `data_location`。

| 系统 | 通常的数据位置 |
| --- | --- |
| Windows | `%APPDATA%\com.linknest.desktop\navigation.json` |
| macOS | `~/Library/Application Support/com.linknest.desktop/navigation.json` |
| Linux | `$XDG_DATA_HOME/com.linknest.desktop/navigation.json`；未设置时通常为 `~/.local/share/com.linknest.desktop/navigation.json` |

数据目录由系统和 Tauri 决定，不从前端接收任意保存路径。浏览器预览的 localStorage 与桌面端 JSON 文件相互独立，迁移请使用导出和导入。

自动化验收可在启动进程前将 `LINKNEST_DATA_DIR` 设为临时绝对路径，并将 `LINKNEST_SOCKET` 设为独立 socket 路径。这样可使用合成导航数据验证 CLI，而不修改日常导航文件。普通启动无需设置这些环境变量。

同步集成测试同时将 `LINKNEST_SYNC_MANAGER_DIR` 设为隔离管理器目录（`agent.sock`、`agent.token`），避免临时应用更新真实管理器的注册或同步测试数据。未设置时使用 AI Config Manager 的标准本机端点。

设置 `LINKNEST_DATA_DIR` 的隔离进程不会修改系统开机启动项，避免测试配置覆盖正式安装版的登录启动注册。

## 3. 保存与恢复

一次保存按以下顺序进行：

1. 验证完整数据结构、版本、ID、父子引用、URL、字段长度和大小。
2. 检查磁盘现有数据；损坏数据没有有效备份时返回错误，停止写入。
3. 将上一份有效状态保存为 `navigation.backup.json`。首次保存也建立备份。
4. 在同一目录写临时文件，调用 `sync_all`，使用 `tempfile::persist` 原子替换主文件。
5. 同步文件；Unix 额外同步目录。保存成功后前端才应显示“已保存”。

单实例插件避免重复启动后的独立进程同时写文件；进程内 Mutex 串行处理加载和保存。再次打开应用会聚焦现有窗口。前端仍应顺序等待保存，以维持用户操作的先后顺序。

读取主文件失败而备份有效时，原损坏文件会保留为 `navigation.corrupt-<时间标识>-<进程号>.json`，再恢复备份。`storage_warning` 返回恢复说明，前端应提示用户核对近期修改。主文件与备份均不可用时，应用不会以示例数据覆盖它们。

备份只保留上一次有效状态，不是完整的版本历史。重要数据请定期通过导出功能保存到其他位置。

## 4. 窗口、托盘与自启动

主窗口使用 `decorations: false`，标题栏由前端 `components/TitleBar.tsx` 实现：拖动区域通过 `data-tauri-drag-region` 交给 Tauri，最小化、最大化/还原、关闭调用 `@tauri-apps/api/window`。窗口保留上次大小、位置和最大化状态，隐藏再显示时不再恢复默认大小或重新居中。最小逻辑尺寸为 720×560；窗口超出当前显示器工作区时才调整边界，工作区小于最小尺寸时以工作区为限。

`tauri-plugin-single-instance` 首先初始化，按应用标识 `com.linknest.desktop` 保证单实例；再次启动会显示并激活现有窗口，新进程退出。安装版和开发版共享该标识，不能同时运行。

`window_state.rs` 只跟踪正常窗口的大小、位置，独立记录最大化状态，隐藏到托盘前及正常退出时原子保存。普通启动使用系统应用配置目录中的 `.window-state.json`；设置 `LINKNEST_DATA_DIR` 时改用该目录内的 `window-state.json`，方便隔离测试。文件只用于恢复窗口几何及最大化状态，显示与隐藏仍由 `silentStart` 设置决定，不参与偏好同步。

系统托盘在 Rust `setup` 中创建，菜单包含“显示主窗口”“隐藏主窗口”“退出我的导航”。左键单击托盘图标显示窗口；退出菜单只发送 `linknest://quit` 事件，前端等待 `flushPendingSaves()` 成功后调用 `quit_app` 命令退出，避免未保存数据丢失。若托盘创建失败，启动时会强制显示主窗口，避免应用不可达。

设置项保存在 `navigation.json` 的 `settings` 中：

| 字段 | 作用 |
| --- | --- |
| `autoStart` | 通过 `tauri-plugin-autostart` 注册/注销系统登录启动项；窗口启动时也会按该值同步操作系统状态 |
| `silentStart` | 启动时不显示主窗口，只保留托盘图标；未显示时可通过托盘“显示主窗口”打开 |
| `closeToTray` | 点击关闭按钮时先等待保存，然后隐藏窗口而不是退出进程 |
| `toggleShortcut` | 全局显示/隐藏主窗口的快捷键，默认 `Alt+Shift+B`；由设置页的录制控件修改，由 Rust 向操作系统注册 |

开发构建会在自定义标题栏显示 `DEV` 标记和 DevTools 按钮。Windows 上 wry 的 `close_devtools` 是空实现，因此 Rust 跟踪打开的 `DevTools - …` 窗口句柄，关闭时发送 `WM_CLOSE`；非 Windows 平台直接调用 `close_devtools`。发布构建会编译出同一命令但返回错误，前端按钮会被 `import.meta.env.DEV` 静态移除。全局快捷键由 `tauri-plugin-global-shortcut` 注册：默认 `Alt+Shift+B`，窗口可见且未最小化时按下会隐藏到托盘；隐藏或最小化时按下会恢复原窗口并聚焦。托盘、CLI 和重复启动共用窗口恢复逻辑。

`autoStart` 在开发模式下会注册 `target/debug/linknest.exe`；发布前应关闭该选项，安装版再重新开启，以指向正式安装路径。

## 5. IPC 接口

| 命令 | 参数 | 返回 |
| --- | --- | --- |
| `load_data` | 无 | `AppData` 或 `null`；失败则拒绝 |
| `save_data` | `{ data: AppData }` | 保存完成后返回空值；失败则拒绝 |
| `data_location` | 无 | 数据文件的绝对路径 |
| `storage_warning` | 无 | 本次启动发生过的恢复说明或 `null` |
| `set_autostart` | `{ enabled: boolean }` | 同步系统开机启动项 |
| `set_toggle_shortcut` | `{ shortcut: string, previous?: string }` | 重新注册全局显示/隐藏快捷键；失败时尝试恢复 `previous` |
| `set_toggle_shortcut_paused` | `{ paused: boolean, shortcut: string }` | 录制新组合键时暂停全局注册，结束后恢复 |
| `quit_app` | 无 | 退出应用；由托盘退出事件在保存完成后调用 |
| `hide_main_window` | 无 | 保存窗口状态后隐藏到托盘；关闭到托盘也使用该命令 |
| `toggle_devtools` | 无 | 开发构建中开关 DevTools，返回当前是否打开 |

数据按“分类 → 分组 → 网站”组织，数组顺序就是手动排序。`schemaVersion` 当前为 `1`，不接受未知版本。限制为 200 个分类、2,000 个分组、20,000 个网站以及 10 MiB 数据文件，实际适用容量还取决于界面与设备性能。它们是防止异常导入的保护上限，不是性能承诺。

## 6. 原生权限与 URL

`capabilities/main.json` 只授予本地 `main` 窗口：

- 读写应用自身数据的四个受控 IPC 命令，以及 `set_autostart`、`quit_app`。
- 自定义标题栏所需的窗口命令：最小化、最大化/还原、关闭、显示/隐藏、聚焦、读取最大化状态和拖动。
- 监听 `linknest://quit` 托盘退出事件。
- 打开、保存原生文件选择对话框。
- 对用户在对话框中选择的文件执行 `stat`、`readTextFile`、`writeTextFile`。未设置整个磁盘或用户目录通配范围，选择产生的临时范围随应用退出清除。
- 使用系统默认浏览器打开 `http://` 和 `https://` 网站。

前端与 Rust 都验证网站 URL，不允许 `javascript:`、`file:`、自定义协议或含用户名密码的链接。生产 CSP 不允许远程脚本、iframe 或对象插件。仅开发 CSP 允许 Vite/React 热更新所需的内联脚本和动态执行。页面使用本地字形/图标，不需要发送收藏列表到第三方图标服务。

主窗口只授予自定义标题栏、托盘事件监听和保存后退出所需的窗口/事件权限，不授予任意路径文件访问或远程内容加载能力；生产应用仍只包含一个本地窗口。

参考：[Capabilities](https://v2.tauri.app/security/capabilities/)、[Opener](https://v2.tauri.app/plugin/opener/)、[Dialog scopes](https://v2.tauri.app/reference/javascript/dialog/)、[File System](https://v2.tauri.app/plugin/file-system/)、[Single Instance](https://v2.tauri.app/plugin/single-instance/)、[tempfile atomic persist](https://docs.rs/tempfile/latest/tempfile/struct.NamedTempFile.html#method.persist)。

## 7. 验证范围

Rust 源码包含 14 个单元测试，覆盖结构校验、危险链接、孤立引用、重复 ID、时间格式、首启、保存重读、上一状态备份、损坏恢复与原文件保护。执行：

```bash
cd src-tauri
cargo test
cargo check
```

在 Windows 11（rustc 1.92、MSVC BuildTools、WebView2 157、150% 缩放）上已实际执行：`cargo test` 16 项通过，`npm run desktop:dev` 成功启动真实窗口并写入 `%APPDATA%\com.linknest.desktop\navigation.json`。实测还修复了两处只在原生 WebView2 暴露的布局问题：溢出几像素的分组标签条会画出带箭头的原生横向滚动条；默认 1280×840 逻辑窗口在 150%/200% 缩放下会超出物理屏幕（现按显示器工作区收窄，最小尺寸下调为 720×560）。

同一环境已实测：自定义标题栏渲染、最小化、最大化/还原、关闭；关闭到托盘后进程保留、窗口隐藏；静默启动下进程启动时窗口保持隐藏；托盘 `linknest://quit` 事件在保存后退出；开机自启动开启时写入 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\LinkNest`，关闭后删除。设置页折叠分节与三项启动/托盘开关均正常保存并在重启后恢复。

开发模式 DevTools 也已实测：标题栏出现 `DEV` 标记与切换按钮，可打开/关闭 WebView2 DevTools。全局显示/隐藏快捷键由 `tauri-plugin-global-shortcut` 注册，默认 `Alt+Shift+B`；启动后已确认该组合被应用占用。设置页录制新组合时会暂停系统注册，避免按下旧组合键时窗口被隐藏；关闭设置页或取消录制会恢复注册。

仍**尚未执行验证**：macOS/Linux 原生编译、系统浏览器调用、原生导入/导出文件对话框、单实例聚焦、关闭前保存等待、真实鼠标拖拽、NSIS 安装与卸载、签名/公证。上线前应在目标系统补测这些项。

## 8. 图标

统一应用标识为深绿色底、白色粗体的两行 LINK 字标。唯一矢量源为 `src-tauri/icons/icon.svg`，不依赖字体；标题栏、导航标识、保存状态栏及浏览器 favicon 直接使用此源，PNG、ICO 和 ICNS 由同一源生成。窗口/任务栏/托盘沿用 Tauri 的默认应用图标，NSIS 安装与卸载程序均显式使用 `icons/icon.ico`。

修改 SVG 后运行 `npm run icons:generate`，用 `npm run icons:check` 检查生成文件是否一致。Python 脚本需要 Pillow，仅用于图标开发，不是应用运行依赖；ICO 包含 16、20、24、32、40、48、64、96、128、256 像素，以适配 Windows 不同缩放。前端构建将 SVG 内联，单文件预览不依赖额外图片文件。
