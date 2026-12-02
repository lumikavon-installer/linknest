# 我的导航 LinkNest

一个用 **Tauri 2 + React + TypeScript + Rust** 实现的本地网站导航工具。

应用统一使用 LINK 文字图标，覆盖界面、窗口、任务栏、托盘、浏览器预览与安装/卸载程序。矢量源及重建方法见 [原生图标说明](docs/NATIVE.md#8-图标)。

层级按 **分类 → 分组 → 网站** 组织：左侧选择分类，顶部切换当前分类的分组，右侧管理分组内的网站。网站通过系统默认浏览器打开。

## 先打开看看

打开 `preview/index.html`，或在 Windows 双击 `start-preview.cmd`，即可使用离线网页预览。预览的脚本、样式和图标都已包含在单个 HTML 中，不依赖 CDN。

预览与桌面应用使用同一套 React 界面和数据模型。预览把数据保存在当前浏览器；Tauri 版把数据保存在本机应用数据目录。两者通过 JSON 导出、导入迁移，数据不会自动共享。部分浏览器或隐私模式可能限制本地 HTML 的存储；遇到提示时，可以运行 `npm run dev` 使用本机网页地址。

当前源码版本 **1.3.1**。桌面安装包附带 `linknest-cli`。各平台安装包和独立 CLI 由版本 tag 触发 GitHub Actions 构建发布。源码和已发布版本位于私有仓库，需有访问权限。[lumikavon/linknest](https://github.com/lumikavon/linknest)

## 功能

| 区域       | 已实现的操作                                                           |
| ---------- | ---------------------------------------------------------------------- |
| 左侧分类   | 新增、改名、图标和颜色、拖拽排序、菜单上移/下移、删除及子内容确认      |
| 顶部分组   | 新增、编辑、移动到其他分类、拖拽排序、菜单左右移动、删除及所属网站确认 |
| 网站       | 新增、编辑、跨分类/分组移动、删除、网址校验、描述、标签、颜色、收藏    |
| 浏览与查找 | 全部网站、我的收藏、最近访问、全局搜索、名称排序、最近访问排序         |
| 显示       | 卡片/列表、浅色/深色/跟随系统、舒适/紧凑密度、窄屏侧栏                 |
| 窗口       | 无边框自定义标题栏，最小化、最大化/还原、关闭；开发模式显示 DevTools 按钮         |
| 启动与托盘 | 开机自启动、静默启动、关闭时最小化到托盘、托盘显示/隐藏/退出          |
| 批量管理   | 网站多选、筛选结果全选，分类与分组批量删除及级联影响确认               |
| 设置       | 水平标签页：外观与显示、启动与托盘、数据与备份、快捷键、数据同步       |
| 快速打开   | `Ctrl/⌘ + P` 跨分类搜索，方向键选择，Enter 打开                       |
| 数据同步   | 通过 AI Config Manager 独立控制偏好与导航列表同步，查看连接与同步状态 |
| 命令行     | `linknest-cli` 通过本地 Unix socket 查询、管理正在运行的桌面应用        |
| 数据       | 自动本地保存、保存失败提示及重试、上一有效状态备份、备份合并或替换     |
| 操作       | `Ctrl/⌘ + K` 搜索，`Ctrl/⌘ + N` 添加网站，`Esc` 关闭弹窗或清空搜索；全局 `Alt + Shift + B` 显示/隐藏主窗口（可在设置中自定义） |

初次启动为空白导航，不再填入示例分类、分组和网站。旧版升级会一次性清理未修改过的默认示例，先保留完整备份；手动添加、修改、移动、访问或调整收藏的内容，以及这些内容所需的分类和分组会保留。

拖动分类、分组可调整顺序；网站在手动排序下可按落点前后插入，卡片和列表均支持。将网站拖到分组标签可直接转移；拖过左侧分类会展开目标分组，可直接放入。放到有多个分组的分类上会先选择目标分组，空分类可确认创建“常用网站”分组后移入。将分组拖到其他分类会连同所属网站一起转移。搜索、收藏和名称排序下的网站仍可拖动转移，批量选择期间禁用拖动；目标分组已有相同网址时会保留原内容并提示。

### 常用操作

1. 点击左侧「新建分类」，填写名称，选图标和颜色。每个新分类自动包含一个「常用网站」分组。
2. 在顶部点击「新建分组」，按用途继续细分。
3. 点击「添加网站」，填写名称、网址、所属分类及分组；可以补充标签和描述。
4. 网站卡片本体用于打开网址；星标用于收藏；更多菜单用于编辑、复制、排序、删除。
5. 在「编辑 / 移动网站」中更换所属分类和分组即可移动网站；分组也可以整体移到另一个分类。
6. 「手动排序」下可拖拽当前分组内的网站卡片。分类、分组也可拖拽；所有排序都有菜单按钮作为替代方式。
7. 在「偏好设置 → 数据与备份」导出 JSON。导入时默认追加为新分类，保留当前内容；替换全部数据需要再次勾选确认。
8. 在「偏好设置 → 启动与托盘」开启开机自启动、静默启动或关闭到托盘。托盘菜单可显示/隐藏主窗口并退出应用。在「偏好设置 → 快捷键」可自定义全局显示/隐藏快捷键（默认 `Alt + Shift + B`）；开发构建的 DevTools 按钮位于标题栏右侧。
   应用只运行一个实例，重复启动会激活已有窗口。窗口隐藏到托盘及退出重启后都会恢复上次大小、位置和最大化状态。
9. 按 `Ctrl/⌘ + P` 搜索并快速打开任意分类的网站；按方向键切换结果、Enter 打开、Esc 关闭。原有 `Ctrl/⌘ + K` 仍聚焦主界面搜索。
10. 在「偏好设置 → 数据同步」独立开启偏好与导航列表同步，并查看管理器连接、自动计划和上次同步结果。偏好同步包含主题、视图、密度、删除确认、静默启动和关闭到托盘；导航列表同步包含分类、分组、网站及其顺序、标签、收藏与访问统计。开机自启动、全局快捷键和窗口状态保留在本机。
11. 使用批量选择勾选网站、全选当前筛选结果后删除；分类和分组也可批量管理。删除前会显示受影响的分类、分组、网站数量，取消确认不会删除。

导航列表作为一个完整同步项，避免分类、分组和网站引用关系被拆开。AI Config Manager 按整个同步项的更新时间选择版本；接收时再次检查本地版本，遇到并发修改会拒绝覆盖并保留本地草稿。单项同步上限为 1 MiB，超限会显示错误，不截断导航数据；本地文件仍受原有容量限制。

## 本机运行 Tauri

### Windows 10 / 11

先按 [Tauri 官方前置环境](https://v2.tauri.app/start/prerequisites/) 安装：

- Node.js 22 或更新的 LTS，包含 npm。
- Rust stable，版本不低于 1.90，使用 MSVC 工具链。
- Microsoft Visual Studio C++ Build Tools，勾选「使用 C++ 的桌面开发」。
- Microsoft Edge WebView2 Runtime。

在项目根目录执行：

```bash
npm ci
npm run desktop:dev
```

也可以双击 `start-desktop.cmd`。该脚本只检查工具并安装项目依赖，不会自动安装系统工具链。

生成 Windows NSIS 安装包：

```bash
npm run build:windows
```

或者双击 `build-windows.cmd`。构建成功后查看 `src-tauri/target/release/bundle/nsis/`。首次编译需要联网下载 npm/Cargo 依赖和打包工具。安装包未配置代码签名。

安装时选择 English 或简体中文，开始菜单和已创建的桌面快捷方式分别显示为 `LinkNest` 或 `我的导航`。安装器需要管理员权限，并将 `linknest-cli.exe` 安装到 `%WINDIR%\System32`，安装后可直接在终端运行 `linknest-cli --help`。CLI 通过正在运行的 LinkNest 查询和修改数据。 [CLI 使用说明](docs/CLI.md)

### macOS / Linux

按 Tauri 官方文档准备对应平台的 Rust、系统 WebView 和编译依赖后运行：

```bash
npm ci
npm run desktop:dev
npm run desktop:build
```

macOS 构建生成 `.app` 和 `.dmg`。构建后运行 `npm run build:macos:pkg` 可生成系统安装包，安装应用并写入 `/usr/local/bin/linknest-cli`。Linux 使用 `.deb` 安装桌面应用和全局 CLI，应用菜单名称随桌面语言显示为 `LinkNest` 或 `我的导航`。`.AppImage` 和拖放安装的 `.app` 可携带 CLI 便携使用。

### 只开发网页界面

```bash
npm ci
npm run dev
```

默认地址为 `http://127.0.0.1:1420/`，仅监听本机。生产构建及单文件预览：

```bash
npm run build
npm run build:preview
```

`dist/` 是 Tauri 使用的前端产物；`preview/index.html` 是可独立打开的网页预览。

### 版本升级与发布

```bash
npm run version:set -- 1.2.0
npm run version:check
npm test
npm run desktop:build
git add .
git commit -m "Release LinkNest 1.2.0"
git tag -a v1.2.0 -m "LinkNest 1.2.0"
git push --atomic origin main v1.2.0
```

版本脚本同时更新 npm、Tauri、桌面 Rust crate、CLI crate 和锁文件。`CI` 在主分支提交和 PR 上验证。`Release` 在 `v*` tag 上重新验证并发布 Windows NSIS、Linux DEB/AppImage、macOS APP/DMG/PKG 和独立 CLI。tag 必须与源码版本一致，已发布 tag 应保留在原提交。

偏好同步 SDK 的生产源码及 MIT 许可证包含在 `vendor/ai-config-sync/`，远端构建不依赖本机相邻的 AI Config Manager 目录。应用启动会探测本机管理器并尝试注册或更新回调；管理器离线时应用仍可正常使用，并在管理器恢复后重试。

## 本地数据与恢复

桌面版数据位置以「设置」内显示的绝对路径为准。Windows 通常为：

```text
%APPDATA%\com.linknest.desktop\navigation.json
```

同目录的 `navigation.backup.json` 保存上一有效状态。写入使用同目录临时文件与原子替换，应用以单实例运行，前端串行提交保存。关闭原生窗口时等待保存完成；保存失败会保留窗口并提示重试或导出。

主文件损坏且自动备份有效时，保留损坏文件并恢复备份；主文件和备份都无效时停止写入，不用初始示例覆盖。详细处理方式见 [docs/NATIVE.md](docs/NATIVE.md)。

若主文件及备份同时损坏：先退出应用，把整个数据目录复制到安全位置，再移走损坏的 `navigation.json` 和 `navigation.backup.json`，重新启动后从「设置」导入先前手动导出的有效 JSON。不要在没有副本的情况下删除原数据。

浏览器预览使用 localStorage。它不提供跨浏览器同步；清除浏览器数据可能清除预览中的收藏。建议在迁移或清理浏览器前先导出。

**备份合并采用追加策略**：导入文件中的分类重新分配 ID 并加入当前列表，不按名称自动去重；重复导入会得到独立副本。这样同名分类不会覆盖现有内容。编辑网站时阻止同一分组新增相同的标准化网址。

## 数据结构

`AppData` 包含：

| 字段            | 作用                                                                |
| --------------- | ------------------------------------------------------------------- |
| `schemaVersion` | 当前格式为 `1`，未知版本拒绝导入                                    |
| `categories`    | 分类；保存名称、图标、颜色和创建时间                                |
| `groups`        | 分组；通过 `categoryId` 归属分类                                    |
| `websites`      | 网站；通过 `groupId` 归属分组，包含 URL、描述、标签、收藏、访问统计 |
| `settings`      | 主题、视图、密度、删除确认、开机自启动、静默启动、关闭到托盘、显示/隐藏快捷键 |

数组顺序就是手动排序；删除父层时同步删除所属子项。导入验证版本、字段、全局 ID 唯一性、父子引用、HTTP(S) URL、日期、数量和文件大小。

保护上限为 200 个分类、2,000 个分组、20,000 个网站和 10 MiB 文件；这不是经过压力测试的性能承诺。适合个人常用网站收藏规模，暂未引入虚拟列表或 SQLite。

## 项目目录

```text
linknest/
  src/
    App.tsx                 主界面与应用状态
    components/             网站卡片、编辑表单、弹窗、设置、标题栏
    lib/model.ts            数据类型、校验、搜索、排序与层级操作
    lib/platform.ts         Tauri / 浏览器存储与平台适配
    lib/seed.ts             空白导航与默认偏好
    styles.css              主题、桌面及窄屏布局
    *.test.tsx              UI 交互测试
    lib/*.test.ts           数据和保存测试
  src-tauri/
    src/                    原生命令、验证、原子保存与恢复
    capabilities/           最小化桌面权限
    icons/                  原生图标及生成脚本
    tauri*.conf.json         基础与分平台配置
    Cargo.toml              原生依赖
  preview/index.html        单文件离线预览
  dist/                     已构建的前端产物
  docs/NATIVE.md            原生构建、权限和恢复说明
  docs/VERIFICATION.md      本次验证记录与尚未验证部分
  package-lock.json         npm 依赖锁
```

## 验证与交付边界

运行前端测试、类型检查和构建：

```bash
npm test
npm run build
```

在具备原生工具链的电脑运行：

```bash
cd src-tauri
cargo test
cargo check
```

本次测试和构建结果见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。本地 Tauri 主窗口、系统浏览器调用、原生文件选择、实际拖拽手感和安装卸载仍需在目标系统完成验收。

跨设备同步通过本机 AI Config Manager 配置的同步目标和加密机制完成；应用不另建账号系统。开机自启动、静默启动和关闭到托盘仅在 Tauri 桌面版生效。所有网站图标使用内置图形或文字，不向第三方 favicon 服务发送收藏的网址。

## 参考

- [Tauri 官方前置环境](https://v2.tauri.app/start/prerequisites/)
- [Tauri Vite 配置](https://v2.tauri.app/start/frontend/vite/)
- [Tauri Opener](https://v2.tauri.app/plugin/opener/)
- [Tauri Capabilities](https://v2.tauri.app/security/capabilities/)
