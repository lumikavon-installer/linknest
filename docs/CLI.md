# LinkNest 本地 socket CLI

`linknest-cli` 通过真正的 Unix domain socket 控制正在运行的 LinkNest。Windows 使用 `uds_windows` 的 AF_UNIX socket 文件，需要 Windows 10 1803 或更新版本；Unix 使用标准库 Unix socket。客户端不导入 Tauri GUI 库，也不直接修改应用数据文件。

## 构建与安装

桌面开发启动和正式打包会自动编译 CLI。系统安装包会把 CLI 放进系统命令目录，安装完成后即可在终端使用。

| 系统安装包 | CLI 路径 |
| --- | --- |
| Windows NSIS | `%WINDIR%\System32\linknest-cli.exe` |
| Linux DEB | `/usr/local/bin/linknest-cli` |
| macOS PKG | `/usr/local/bin/linknest-cli` |

Windows 安装器和 Linux 包在卸载时移除各自安装的全局 CLI。macOS `.app` 内的 CLI 位于 `Contents/MacOS/linknest-cli`，Linux `.AppImage` 解包后可在 `squashfs-root/usr/bin/linknest-cli` 找到 CLI。

也可以单独构建，或安装到 Cargo 的命令目录。

```sh
npm run build:cli
cd cli
cargo install --path . --locked
```

构建产物为 `cli/target/release/linknest-cli`，Windows 为 `cli/target/release/linknest-cli.exe`。CLI 是独立 Rust crate。`cargo install` 将 CLI 安装到 Cargo 的 bin 目录。Windows 安装包也会在应用安装目录保留 CLI 副本。

先启动 LinkNest，然后执行：

```sh
linknest-cli --help
linknest-cli --version
linknest-cli socket path
linknest-cli status
```

除帮助为纯文本外，成功命令在 stdout 输出单行 JSON。错误在 stderr 输出 JSON，应用错误退出码为 1，参数、连接、协议或文件错误为 2。`--version`、`--help` 和 `socket path` 无需应用运行。`status` 包含版本、协议版本、PID、socket 路径、数据文件位置、revision、是否已有数据以及条目数量。

## Socket 路径与生命周期

默认路径：

| 系统 | 路径 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\LinkNest\ipc\linknest.sock` |
| Unix | `$XDG_RUNTIME_DIR/linknest/linknest.sock`，运行目录变量有效且路径足够短时优先使用 |
| Unix 回退 | 系统临时目录中的 `ln-<有效 uid>/linknest.sock`；临时目录路径过长时使用 `/tmp/ln-<uid>/linknest.sock` |

应用启动前设置 `LINKNEST_SOCKET` 可改变服务端地址。CLI 按 `--socket PATH`、`LINKNEST_SOCKET`、默认路径的顺序选择地址。路径必须为绝对路径，Windows/Linux 不超过 107 字节，macOS 不超过 103 字节。不会截断长路径；路径过长时请设置较短地址。

```powershell
$env:LINKNEST_SOCKET = "$env:LOCALAPPDATA\LinkNest\ipc\linknest.sock"
linknest-cli --socket "$env:LOCALAPPDATA\LinkNest\ipc\linknest.sock" status
```

Unix socket 的父目录必须由当前有效 uid 持有，权限为 `0700`，socket 权限为 `0600`。服务端创建目录时使用 `0700`；已有目录权限不正确时返回错误，请使用独立的私有目录。`socket path` 只解析路径，不创建目录。

Windows 新目录使用受保护的当前用户 DACL；已有目录和 socket 会检查所有者及 ACL，只允许当前用户、SYSTEM 和管理员访问。共享目录会被拒绝，应用不会修改用户指定的现有目录权限。

绑定前会检查现有路径，只允许清理确认已失效的 socket。普通文件、符号链接、活跃 socket，以及无法判断是否失效的 socket 均不会覆盖。Windows 使用 AF_UNIX reparse tag 验证文件类型，并保留文件句柄与文件 ID；Unix 检查 socket 类型、属主及设备/inode。退出时核对身份后只清理本次实例创建的 socket。

## 读取、导出与 revision

```sh
linknest-cli data get
linknest-cli data export
linknest-cli data export backup.json
linknest-cli data export --output backup.json
linknest-cli categories list
linknest-cli groups list --category CATEGORY_ID
linknest-cli websites list --group GROUP_ID --favorite true --offset 0 --limit 20
linknest-cli websites get WEBSITE_ID
linknest-cli websites search "开发 文档" --category CATEGORY_ID
linknest-cli settings get
```

读取结果包含 `revision`。列表结果为 `{revision, items, total, offset}`，单项结果为 `{revision, item}`。列表保留应用数组顺序；搜索将空白分隔的词分别进行不区分大小写的匹配，网站搜索包含标题、URL、描述、标签及所属分组、分类名称。

没有现有数据时，查询返回空的合法导航结构和 `exists: false`，revision 对应磁盘上的“无文档”状态。不会创建示例条目或初始化数据文件。主文件异常时可读取有效备份并返回 warning，但查询不会恢复或重写主文件。

带文件参数的 `data export` 创建可供应用或 CLI 导入的原始数据 JSON，stdout 返回导出路径和 revision；已有目标文件会被拒绝。省略文件参数时输出包含数据和 revision 的 JSON 响应。

## 添加与更新

以下 JSON 参数示例适用于 POSIX shell 和正确保留原生参数引号的 PowerShell 7。遇到旧版 PowerShell 引号问题时，使用 `@FILE` 读取 JSON 文件，或通过 `-` 从 stdin 读取。

```sh
linknest-cli categories add '{"name":"工作"}'
linknest-cli groups add '{"categoryId":"CATEGORY_ID","name":"常用"}'
linknest-cli websites add '{"groupId":"GROUP_ID","title":"示例","url":"example.com","tags":["文档"]}'
linknest-cli categories update CATEGORY_ID '{"name":"开发","color":"#16836B"}'
linknest-cli groups update GROUP_ID '{"categoryId":"OTHER_CATEGORY_ID"}'
linknest-cli websites update WEBSITE_ID '{"favorite":true,"description":"常读资料"}' --expected-revision REVISION
linknest-cli settings update '{"theme":"dark","density":"compact"}'
linknest-cli settings update '{"autoStart":true,"toggleShortcut":"Alt+Shift+B"}'
linknest-cli websites add @website.json
```

分类必填 `name`；分组必填 `categoryId` 和 `name`；网站必填 `groupId`、`title`、`url`。添加时可提供 `id`，省略时生成唯一 ID。时间、默认图标和颜色、网站空描述/标签、访问计数及收藏状态会自动填写。分类默认图标为 `folder`，网站为 `globe`，默认颜色 `#16836B`。添加分类不会自动添加分组。

更新只改变提供的业务字段，不能更换 ID、创建时间或直接篡改访问计数。网站更新会刷新 `updatedAt`。URL 规范化支持省略 `https://`，只允许无账户信息的 HTTP/HTTPS URL；同一分组中已存在的规范化 URL 会返回 `duplicate_url`。移动网站到其他分组也会检查重复，其他分组可保存相同 URL。

所有数据写入在应用的 `StorageState.inner` 锁下重新读取当前数据、检查 revision、修改、验证并调用 `storage::save_revision`，与 UI 和同步共用存储事务。添加、更新与打开网站支持可选 `--expected-revision`；省略时基于锁内最新文档进行局部修改。需要“只修改我刚才看到的数据”时，请总是传入上次读取的 revision。

设置更新及导入会协调系统自启动和全局快捷键。快捷键不可注册时拒绝保存，保存失败时尝试恢复系统设置。需要原生设置的事务安排在 GUI 线程上，并使用非阻塞锁检查，避免后台线程持有存储锁等待 GUI 的死锁。修改成功后释放锁、调用同步变更通知，并发出 `linknest://data-changed`；设置变更同时发出 `linknest://settings-changed`。

## 删除与导入

每次删除以及完整导入都必须明确传入当前 `--expected-revision`。CLI 和 socket 服务端都会执行检查；通用 request 也不能绕过。

```sh
linknest-cli data get
linknest-cli websites delete WEBSITE_ID --expected-revision REVISION
linknest-cli groups delete GROUP_ID --cascade --expected-revision REVISION
linknest-cli categories delete CATEGORY_ID --cascade --expected-revision REVISION
linknest-cli data import backup.json --expected-revision REVISION
linknest-cli data import - --expected-revision REVISION
```

非空分类或分组没有 `--cascade` 时返回 `cascade_required`。分类级联删除所属分组及其网站，分组级联删除所属网站，与 UI 的层级规则一致。响应的 `deleted` 提供各类删除数量。

导入是完整替换，包含设置；支持原始文档、`data get/export` 的 stdout 响应，以及 `{revision, data}` 包装。导入验证完整模型、父子关系、ID 唯一性和按组 URL 去重。缺少旧 revision 返回 `revision_required`；revision 已变化返回 `revision_conflict`，错误包含 `currentRevision`。发生冲突时重新读取并人工决定下一步；不要自动用错误返回的新 revision 重试整份旧数据。

## 打开网站、窗口和同步

```sh
linknest-cli websites open WEBSITE_ID
linknest-cli window show
linknest-cli window hide
linknest-cli window toggle
linknest-cli sync status
linknest-cli sync run
linknest-cli sync enable true
linknest-cli sync navigation-enable true
linknest-cli sync auto false
linknest-cli sync reconnect
```

打开网站使用应用 opener；成功打开后保存递增的 `visitCount` 和新的 `lastVisitedAt`。若打开后磁盘保存失败，浏览器仍可能已经打开，请先读取最新状态再决定是否重试。

同步调用应用的 `config_sync` 接口，支持刷新、注册重试和重新连接。`sync run` 立即返回 `accepted: true`，同步在后台继续；通过 `sync status` 查询 `request_running`、`request_action` 和 `last_run` 中的完成结果。运行中的状态查询读取最近一次已检查的状态，不等待长时间同步；其他导航命令仍可使用。`accepted` 表示任务已接收，最终同步成功与否以 `last_run` 为准。

`sync enable` 控制偏好，`sync navigation-enable` 独立控制导航列表。`sync status` 顶层保留偏好状态，`navigation` 字段为分类、分组、网站列表状态；`sync auto` 设置本应用两个项目的自动参与，`sync run` 只启动一次本应用范围的同步。自启动、快捷键及窗口状态不随导航列表同步。单项导航同步上限为 1 MiB，超限不截断数据。

其他同步控制请求最多等待 18 秒；超时不代表操作没有执行，可查询状态后再决定是否重试。同一时间只允许一个同步控制请求，状态查询始终可用。

## JSONL 协议与通用 request

每条连接读取一条以 LF 结尾的 UTF-8 JSON 请求，返回一条以 LF 结尾的 JSON 响应，然后关闭连接。协议版本 1 不需要 request ID，一个请求对应一个响应。

```json
{"method":"websites.update","params":{"id":"WEBSITE_ID","changes":{"favorite":true},"expectedRevision":"REVISION"}}
```

```json
{"ok":true,"result":{"revision":"NEW_REVISION","item":{}}}
```

```json
{"ok":false,"error":{"code":"revision_conflict","message":"Data changed; read the current data and retry deliberately","currentRevision":"CURRENT_REVISION"}}
```

```sh
linknest-cli request websites.list '{"groupId":"GROUP_ID","offset":0,"limit":20}'
linknest-cli request categories.add '{"item":{"name":"工作"}}'
linknest-cli request settings.update '{"changes":{"theme":"dark"},"expectedRevision":"REVISION"}'
```

方法名为便利命令中两段名称以 `.` 连接，例如 `data.import`、`categories.delete`、`websites.search`、`window.toggle`、`sync.auto`，`status` 除外。CRUD 添加参数为 `{item}`，更新为 `{id, changes}`，获取和打开为 `{id}`，删除为 `{id, cascade?, expectedRevision}`，导入为 `{data, expectedRevision}`，同步开关为 `{enabled}`。列表过滤参数为 `categoryId`、`groupId`、`query`、`favorite`、`offset`、`limit`。

文档上限为 10 MiB，请求和响应帧上限为 10 MiB + 64 KiB。读取请求和写入响应各有 3 秒绝对截止时间，持续发送少量数据不能无限延长连接；客户端连接等待 3 秒，响应等待 25 秒。服务端使用一个串行后台工作线程，存储锁等待上限为 2 秒；不会为每条连接创建工作线程。

## 实现与验证

应用在初始化存储和偏好同步桥接后启动 socket 服务，退出时清理自身端点。GUI 与 CLI 共用 `ipc_client.rs` 协议代码，独立 CLI crate 位于 `cli/`。前端监听 `linknest://data-changed` 和 `linknest://settings-changed`，在串行保存队列后读取，并按条目 ID 与字段三方合并；冲突保留草稿、拒绝覆盖。

`ipc.rs` 的测试覆盖 CRUD 默认值、网址规范化/去重、危险 URL、不可变 ID、访问计数、CAS 条件、级联删除、只读不创建/恢复文件、临时真实 socket JSONL 往返、普通文件/活跃 socket 保护、失效 socket 重绑和读取截止时间。运行：

```sh
npm run build:cli -- --debug
cargo test --manifest-path=src-tauri/Cargo.toml --locked --lib ipc::tests
```
