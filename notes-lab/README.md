# 小米便签功能重构 · 便签本

这是中南大学软件工程课设的本地单用户便签应用。参考 MiCode/Notes 的业务流程，使用 Node.js 24 自带 HTTP 和 SQLite，浏览器界面可离线运行。

## 从项目根目录启动

在 PowerShell 中运行：

```powershell
node --version
node .\notes-lab\server.mjs
```

使用 Node.js 24。启动后在浏览器地址栏打开 `http://127.0.0.1:4173/`。无须联网和 `npm install`。按 `Ctrl+C` 停止，重启后同一数据库里的便签仍存在。默认数据库为 `notes-lab/data/notes.sqlite`。

独立演示可指定另一个本地数据库和端口：

```powershell
$env:NOTES_DB = Join-Path $PWD 'notes-lab\data\demo.sqlite'
$env:NOTES_PORT = '4174'
node .\notes-lab\server.mjs
```

这时访问 `http://127.0.0.1:4174/`。恢复默认时打开新的 PowerShell 窗口，或移除上述两个环境变量。文件用 SQLite WAL 模式保存；要复制完整数据库用于归档时，先停止服务。

## 演示一次完整流程

1. 点击「新建文件夹」，输入「软件工程」并创建。进入该文件夹后点击「新建便签」。
2. 第一行写「软件工程课设」，第二行写「整理需求编号并检查验收证据」。点击「返回并保存」。
3. 搜索只出现在第二行的「验收证据」，点结果重新打开，检查两行内容。停止并重启服务，再查一次。
4. 打开便签移入回收站，从回收站点开并恢复，回到「软件工程」文件夹检查。
5. 新建后直接返回，确认列表没有新增空条目。如果只输三个空格，列表会出现一条「无标题」便签。

直接打开 `prototype.html` 可以看离线原型。它使用内存样例，刷新时重置。需要体验实际持久化时，通过上面的 HTTP 地址打开。

## 可复现测试

```powershell
cd .\notes-lab
node --test
node .\benchmark.mjs
```

接口测试和基准运行于内存或临时库。浏览器测试可选，已有 Playwright 模块和 Chromium 系浏览器时，设置 `PLAYWRIGHT_MODULE` 为 Playwright 的 `index.mjs` 绝对路径、`BROWSER_PATH` 为浏览器可执行文件，然后运行 `node .\browser-smoke.mjs`。可用 `SCREENSHOT_DIR` 指定测试截图目录。

## 源码入口

- `prototype.html` 与 `public/`：浏览器界面、视图控制和离线原型数据。
- `server.mjs`：本机 HTTP 应用、参数校验和静态文件入口。
- `store.mjs`：SQLite 表、查询、事务及恢复。
- `server.test.mjs`、`browser-smoke.mjs`、`benchmark.mjs`：接口、浏览器与基准验证。

[开源方案调研](../课设文档/开源方案调研.md)记录来源、实际选型与运行前提。
