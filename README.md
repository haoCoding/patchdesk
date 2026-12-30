# 补丁发版台（patchdesk）

把 NC 补丁 zip 一次提交到多个测试环境的桌面小工具（Windows / macOS）。

- **发版**：拖入补丁包，或点击拖放框 /「选择补丁包」选，每个包选「部署到」哪个环境（或所有环境），填问题清单号、测试人，
  一次提交；各环境可以同时发，也可以按顺序发。可选「打完补丁后发版上线并重启测试环境」。
- **最近发版**（发版页里的页签）：按环境查看自己最近 10 张发版单和每行的执行状态；可勾选环境重启。
- **重启等待**：发出重启后自动探测服务停止、启动，进度显示在页面顶部；关掉窗口也继续，完成后弹系统通知。
- **FTP**：左栏本地目录、右栏 FTP / FTPS / SFTP 远程目录，页签切换不同的 FTP 环境。右键菜单或左右拖拽上传下载，
  文件夹连同子目录一起传；两栏右键可创建目录（或创建并进入）、改名、删除，本地栏「打开」在资源管理器里打开
  文件夹（选中文件时只定位、不运行）。从资源管理器拖进右栏也是上传。
  两栏上方有一条拖放区：拖入或点击选择文件，一键上传到「默认目录/年-月-日」（如 `/patch/2026-12-30/`，没有就自动建）。
  两栏工具栏的「默认目录」按钮回到各自的默认目录，「今天」按钮进入各自默认目录下今天的目录（没有就建）。
  先传成临时文件、核对大小后再改名，中途断开不会留下半截文件。
- **密钥**：每个环境的个人密钥、FTP 密码存在系统密钥库（Windows 凭据管理器 / macOS 钥匙串），不写进配置文件，
  也不回传给界面。SFTP / FTPS 首次连接要核对服务器指纹，之后指纹变了会拒绝连接。

服务端不在本仓库，由各团队在自己的 NC 上按 [发版服务协议说明](docs/发版服务协议说明.md) 实现。

## 使用

1. 设置 → 发版环境 → 添加环境：填名称、服务地址（`http://主机:端口`）、NC 用户编码、个人密钥，点「测试连接」。
2. 发版页拖入补丁 zip。包名以「问题清单号_」开头时自动填好清单号。
3. 提交。部分环境失败时表格会保留，把「部署到」改成失败的环境再提交，避免在已成功的环境重复建单。

FTP：设置 → FTP → 添加：选协议，填主机、端口、用户名、密码、服务器默认目录和本地默认目录，点「测试连接」
（SFTP / FTPS 会显示服务器指纹，向管理员核对后信任），保存。同一页可设置同名文件怎么处理（询问 / 覆盖 / 跳过）。
之后在左侧「FTP」页里操作；快捷键 F5 刷新、F2 重命名、Del 删除（本地栏删除进回收站）。
FTP 服务器没声明 UTF-8 时按 GBK 发文件名，识别不对可在环境里手选编码。上传需要账号有写入、改名和删除权限。

## 开发

需要 Node 20+、Rust stable，以及各平台的 [Tauri 2 前置依赖](https://v2.tauri.app/start/prerequisites/)。

```bash
cd desktop
npm install
npm run tauri dev        # 开发运行
npm run test             # 前端单测
cd src-tauri && cargo test --no-default-features   # Rust 单测
```

推送前 `.githooks/pre-push` 会跑全部门禁（组件体量、fmt、eslint、tsc、vitest、clippy、cargo test），
启用：`git config core.hooksPath .githooks`。

代码结构：

| 位置 | 内容 |
|---|---|
| `desktop/src-tauri/src/release/` | 发版业务：协议客户端、提交任务、重启等待、环境配置、密钥库 |
| `desktop/src-tauri/src/commands/release_cmds.rs` | 发版命令 |
| `desktop/src/components/release/` | 发版页（含最近发版页签）、重启等待横幅 |
| `desktop/src-tauri/src/upload/` | FTP：FTP / FTPS / SFTP 连接与指纹、浏览连接缓存、传输队列、本地目录、配置 |
| `desktop/src-tauri/src/commands/upload_cmds.rs` | FTP 命令 |
| `desktop/src/components/upload/` | FTP 页：双栏、传输列表、同名文件与命名弹窗 |
| `desktop/src/components/settings/` | 设置里的发版环境与 FTP 环境 |
| 其余 | 桌面壳（窗口、托盘、自动更新、设计系统），来自 Deskbase |

提交任务和重启等待的状态都在 Rust 侧：开启「关窗时释放界面内存」后关窗会销毁 WebView，
界面重建时从快照命令恢复，之后只听事件。

## 发版前必做

- 生成自己的更新签名密钥对：公钥写进 `desktop/src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`，
  私钥放进仓库 Secrets 的 `TAURI_SIGNING_PRIVATE_KEY`。当前的公钥是壳子自带的，不能用于发版。
- 删掉 `tauri.conf.json` 里本地联调用的 `dangerousInsecureTransportProtocol`。
- 把 `tauri.conf.json` 的 `identifier`（现在是壳子占位的 `com.example.patchdesk`）换成自己的；配置目录跟着它走，发版后再改会丢用户配置。
- 换成自己的图标（`desktop/src-tauri/icons/`，`npx tauri icon logo.png`）。

## 致谢

- 桌面壳来自 [Deskbase](https://github.com/lzlkyb/deskbase)（MIT）。
- 发版服务客户端与重启等待移植自 [NCForge](https://github.com/lzlkyb/NCForge)（MIT，Copyright (c) 2026 nc-forge contributors）。

## 许可

[MIT](LICENSE)
