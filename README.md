# MEMTLE

MEMTLE 是可独立运行的本地记忆引擎。输入带时间的原文，按问题或编号取回带版本的证据。应用负责身份授权和生成回答。这里维护引擎源码、测试和可选的 DSH / DIVA 组件。

## 快速开始

使用 Node.js 24.22.3 和 npm 12。SQLite 需要原生扩展，缺少对应预编译包时需准备 node-gyp 编译环境。

```sh
git clone https://github.com/vivy-dsh/memtle-dsh.git
cd memtle-dsh
npm ci
npm test
node example.mjs
```

[示例](example.mjs) 在临时目录保存两条记录，跨房间查找两份原文。默认路径无需 DIVA、模型服务或 API 密钥。持久使用时给每个身份和工作区分配专用私有目录，跨进程复用同一路径。同一目录只允许一个写入者，退出时调用 close()。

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

本仓尚未发布到 npm。主仓和 DIVA 的现有部署独立维护，克隆此仓不会改动运行中的 DIVA。

## 许可与来源

遵循 [MIT](LICENSE)。保留 [记忆卡许可](memory/LICENSE) 和 [pi-mempalace 移植说明](dsh-mempalace/NOTICE.md)。初始源码来自 vivy-dsh 的以下版本，均以普通文件纳入本仓，无需初始化子模块。

| 目录 | 来源 | 基线 |
| --- | --- | --- |
| dsh-mempalace | [dsh-mempalace](https://github.com/vivy-dsh/dsh-mempalace) | 5f5bf77，移除 Wiki 联查 |
| memory | [dsh-local-memory](https://github.com/vivy-dsh/dsh-local-memory) | d131784 |
| dsh-actmem-recap | [dsh-actmem-recap](https://github.com/vivy-dsh/dsh-actmem-recap) | f349307，客户端取自 Wiki 接入前的 b25b36d |
| _shared | [dsh-plugin-shared](https://github.com/vivy-dsh/dsh-plugin-shared) | d271dbf |
