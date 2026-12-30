# MEMTLE

MEMTLE 给本地 DSH Web 增加记忆卡、长期归档和逐轮回顾。安装一个 `dsh-memtle` 即可，不需要 DIVA、Superagent、独立身份服务或额外的记忆插件。也可以在 Node.js 中直接调用[记忆引擎](#作为独立-node-库使用)。

## 在空白 DSH 中启动

以下命令使用 Node.js 24.22.3、npm 12 和官方 `@deepseek-ai/dsh@0.4.0-rc.2`。使用 GitHub [v0.8.1 源码](https://github.com/vivy-dsh/memtle-dsh/releases/tag/v0.8.1)，无需全局安装 CLI。选择一个新目录执行。若已解压源码，直接进入解压后的目录，从 `npm ci` 开始。

### Windows PowerShell

```powershell
git clone --branch v0.8.1 --depth 1 https://github.com/vivy-dsh/memtle-dsh.git
Set-Location memtle-dsh
npm ci
$env:DSH_HOME = [IO.Path]::GetFullPath((Join-Path $PWD '../memtle-home'))
npx --yes @deepseek-ai/dsh@0.4.0-rc.2 plugin --profile web add "link:$($PWD.Path)"
Set-Location ..
New-Item -ItemType Directory -Force memtle-workspace | Out-Null
Set-Location memtle-workspace
npx --yes @deepseek-ai/dsh@0.4.0-rc.2 web --host 127.0.0.1 --port 0
```

### macOS / Linux shell

```sh
git clone --branch v0.8.1 --depth 1 https://github.com/vivy-dsh/memtle-dsh.git
cd memtle-dsh
npm ci
export DSH_HOME="$(dirname "$PWD")/memtle-home"
npx --yes @deepseek-ai/dsh@0.4.0-rc.2 plugin --profile web add "link:$PWD"
cd ..
mkdir -p memtle-workspace
cd memtle-workspace
npx --yes @deepseek-ai/dsh@0.4.0-rc.2 web --host 127.0.0.1 --port 0
```

DSH 会选择空闲端口并打开本机页面。请保管好终端中的登录链接。左栏打开 **Memtle 记忆管理**，默认显示短期记忆。新主目录中记忆为空，`profiles/web/package.json` 的 bundles 只有 DSH 自带的 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app` 和 `dsh-memtle`。

- **短期记忆**按时间浏览卡片，常驻项单独列在顶部。可以搜索、筛选、手动添加或批量整理。带编号的卡片可点「查看原文」，关闭详情会保留筛选与滚动位置。遗忘卡片会保留已有的长期归档和备份。
- **长期记忆**集中提供原记忆宫殿的档案、房间、知识图谱和日记。档案支持原文和语义检索。按原文浏览时还可以选择来源、时间和排序。档案计数包含分块。
- **设置**中可调整短期衰减、审批常驻、配置长期模型和索引。导入、导出与备份在「数据管理」，归档队列和数据库状态在「运行状态」。

已有 DSH 的用户可先停止目标 Web profile，用原来的 CLI 和 `DSH_HOME` 注册源码目录。不要把统一插件与三个拆分入口装在同一 profile 里。SQLite 需要原生扩展，缺少预编译包时要准备 node-gyp 编译环境。保留安装脚本，`npm ci` 会通过 `prepare` 生成 `client.js`。

## 第一次使用

- **不接对话模型**也能管理记忆卡、导入和检索本地归档。普通手工卡片只写入短期记忆。带原文的卡片完成归档后，可以从短期记忆跳到对应的长期档案。
- **要自动写卡**，先在 DSH 配置可用的对话模型。可以发送“请记住，北岬项目的验收暗号是琥珀渡口”，等该轮回顾写入，再开新会话问“请用 memory_search 查找北岬项目的验收暗号”。分诊会跳过寒暄等轮次。`/recap` 可手动触发回顾，`/recap last` 查看上次结果。
- **要检索原文**，带原文的卡片写入后会异步归档，失败时由定时维护重试。Agent 可用 `memory_search` 搜索，也可用 `memory_browse` 按编号查找。最近五张卡只用于提名可见归档。
- **本地向量检索**默认使用 `Xenova/all-MiniLM-L6-v2`，首次加载需要访问模型源。模型未就绪时可以用关键词检索。离线使用可将完整模型目录放在 `$DSH_HOME/mempalace/models/Xenova/all-MiniLM-L6-v2/`，包含配置、tokenizer 和 `onnx/model.onnx`。也可在 `$DSH_HOME/mempalace/config.json` 设置 `modelCacheDir` 指向包含 `Xenova` 的目录。

## 重启、备份和卸载

1. 用 Ctrl+C 停止 Web。重开终端时，先把 `DSH_HOME` 重新设为上面同一个绝对路径，再在工作目录运行启动命令。无须重复注册。更新源码后，在插件目录重新执行 `npm ci` 再启动。请保留 `link:` 指向的目录。
2. 备份或迁移时，停止宿主并复制整个 `DSH_HOME`，保留 `memtle/storage-key`。同一主目录的多个 profile 共享数据。不同用户请使用各自的私有目录，避免多个宿主同时写同一份库。已有显式身份绑定的库须保留原绑定。
3. 记忆卡、逐轮原话、长期归档和备份可能包含敏感内容。遗忘卡片不会清除已有归档、会话原文和备份。自动分诊和提炼会将相关内容发送给所选模型服务，并可能产生费用。
4. 停止宿主，保持原 `DSH_HOME`，执行以下命令卸载。数据会保留。重新注册统一插件即可继续访问。

```sh
npx --yes @deepseek-ai/dsh@0.4.0-rc.2 plugin --profile web remove dsh-memtle
```

## 验证安装

在 MEMTLE 源码目录执行 `npm test`。要复测完整 Web 生命周期，另准备一个官方 DSH CLI，传入其 `lib/bin.js` 的实际路径。以下两个测试分别使用临时默认主目录和自定义主目录，不需要 API 密钥。

```sh
node tests/clean-dsh.mjs /path/to/node_modules/@deepseek-ai/dsh/lib/bin.js .
node tests/clean-dsh.mjs /path/to/node_modules/@deepseek-ai/dsh/lib/bin.js . --custom-home
```

每次会安装插件、启动 Web、写卡、检索归档、检查修改冲突和备份、重启、卸载、验证入口消失、重装并读回原数据。测试仅在本机随机端口运行，不改现有 profile。

## 作为独立 Node 库使用

在已执行 `npm ci` 的源码目录运行 `node example.mjs`。[示例](example.mjs) 在临时目录保存两条记录并跨房间查询。默认路径无需 DSH、模型服务或 API 密钥。将下面的代码保存为包目录内的 `.mjs` 文件即可使用包名自引用。持久数据应选择专用私有目录，同一目录只允许一个写入者，退出时调用 `close()`。

```js
import { openMemory } from 'dsh-memtle'

const memory = await openMemory({ home: './private-data' })
try {
  await memory.observe({ id: 'u101', text: 'KT-31 的试用期限是三日。', at: '2026-01-02' })
  const packet = await memory.recall({ question: 'KT-31 的试用期限是多久？' })
  console.log(packet.evidence)
} finally {
  memory.close()
}
```

## 接入选择

- 根入口与 `dsh-memtle/standalone` 等价。通过 revise(record, expectedRevision) 修订，recall({entry, asOf}) 回读历史。revoke(id) 会阻止历史回读和重新写入该编号。用合成数据试验撤权。
- 传入 relations 或 evolution 开启关系索引或状态演化。按对话创建 thread()。外部规划需显式配置和授权，发送前确认候选原文的可见范围。参见[规划测试](dsh-mempalace/tests/planner.test.mjs)。
- `dsh-memtle/bge` 与 `dsh-memtle/ner` 提供可选本地模型接口，权重需另备。`/adaptive` 与 `/incremental` 供宿主按可见范围构建检索索引。
- `dsh-memtle/diva` 的 bindDiva 需要宿主提供可信私有主会话、身份、工作区与授权代次。memory、dsh-mempalace、dsh-actmem-recap 分别提供记忆卡、长期归档和逐轮回顾插件，依赖 DSH 宿主与同级 _shared。独立入口不会启动这些插件。
- Wiki 已退役。没有 Wiki 服务、写入工具或自动整理任务。对旧工具记录仍执行隔离检查，避免历史敏感内容进入新上下文。

发行渠道为 GitHub Releases，未发布到 npm。DIVA 适配器仅供选择该宿主的开发者使用。

## 许可与来源

遵循 [MIT](LICENSE)。保留 [记忆卡许可](memory/LICENSE) 和 [pi-mempalace 移植说明](dsh-mempalace/NOTICE.md)。初始源码来自 vivy-dsh 的以下版本，均以普通文件纳入本仓，无需初始化子模块。

| 目录 | 来源 | 基线 |
| --- | --- | --- |
| dsh-mempalace | [dsh-mempalace](https://github.com/vivy-dsh/dsh-mempalace) | 5f5bf77，移除 Wiki 联查 |
| memory | [dsh-local-memory](https://github.com/vivy-dsh/dsh-local-memory) | d131784 |
| dsh-actmem-recap | [dsh-actmem-recap](https://github.com/vivy-dsh/dsh-actmem-recap) | f349307，客户端取自 Wiki 接入前的 b25b36d |
| _shared | [dsh-plugin-shared](https://github.com/vivy-dsh/dsh-plugin-shared) | d271dbf |
