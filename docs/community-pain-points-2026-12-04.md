# Antigravity 社区痛点调研记录（2026-12-04）

> 背景：Antigravity 的界面正在调整，本轮只排能在命令行、文件处理、服务端或 SSH 通道独立交付的 PR。第 1–6 节是 Linux.do 用户反馈；后附 Google 问题记录、已有功能排除项、本地样本和 PR 排序。对照代码基线：`main` / `e4c19a6`。
>
> 证据口径：下列六条均为 Exa 索引可见的帖子正文或回帖原文摘录，**整帖直接核对为 0**。公开只读渠道尝试打开第 1 帖一次，返回 `UPSTREAM_BROKEN: IncompleteRead: IncompleteRead(0 bytes read)`，未得到正文；此后没有重试或改走其他正文渠道。这不代表网站要求登录。日期按索引所示 UTC 日期，不从图片推读数据。

## 1. Windows 桌面 App：已有输出后断流，两个版本都复现

来源：[Linux.do #3260744](https://linux.do/t/topic/3260744)（2026-11-27，Exa 原文摘录）。

- 原文：「看语言服务器日志，实际报的是 `stream reading error: unexpected EOF`」。发帖人称 Windows 桌面 App 2.35.2、2.36.0 都复现，任务已开始思考、甚至执行过工具，客户端随后提示 `Model unavailable, retrying`。有一次下行字节停止增长约 60 秒后报 EOF；作者还记录了另一组约 53 秒的样本。
- **限制**：同一用户多次复现，不是独立多帖。连接计数不是最后一个流事件的精确时间，也不能判定哪一端先关闭，更不能把它归为 OAuth 过期。对只读日志诊断有用：区分已有输出后断流与首次连接失败。

## 2. App / CLI / IDE 扩展：删除历史后仍有本地残留

来源：[Linux.do #3257062](https://linux.do/t/topic/3257062)（2026-11-27，Exa 原文摘录）。

- 原文：「在客户端删或者用别的工具删完后，`brain/`、摘要数据库索引、`pb` 缓存以及 CC Switch 同步记录里经常留残骸」。作者称在 macOS 核对过 App 2.37.0、CLI 1.5.21、IDE **扩展** 1.13.0，明确不是旧版独立 Antigravity IDE。
- **限制**：工具作者在推广帖中的自述，只有一个来源，没有分目录体积、删除前后对照，也没逐一说明残留出自哪个客户端或删除方式；不能把同步工具数据算成原生会话空间。可支撑只读分类盘点，不能据此定义删除规则。

## 3. 2.0 迁移：历史留在 App，新的独立 IDE 看不到

来源：[Linux.do #2214914](https://linux.do/t/topic/2214914?tl=zh_CN)（2026-05-20，Exa 回帖原文摘录）。

- 原文：「历史记录全在2.0里面， ide里面没记录，插件也没了，甚至没法在插件中心安装插件，会报网络错误」。同帖另一位用户也报告新版 IDE 没有以前的数据，另有用户说自己只用编辑器版本，没遇到问题。
- **限制**：同帖多位用户，但症状不完全一致；缺小版本、系统和原始安装错误。是 2.0 分流时的迁移线索，不是历史文件已删除或当前版本仍有问题的证明。适合先只读辨认 App、独立 IDE 与旧数据位置，不自动覆盖。

## 4. App 原生 SSH：连上远端后，浏览器授权回调回不到 App

来源：[Linux.do #3196804](https://linux.do/t/topic/3196804?tl=zh_CN)（主题 2026-11-18；回帖 2026-11-22，Exa 原文摘录）。

- #12 原文：「我连上去要我登录, 然后我本地打开浏览器 google 授权完,回调地址又跳不到 antigravity」。主题说的是桌面 App 2.33.0 新增的 SSH，不是旧 IDE 的 Remote SSH。楼主另称「我自动更新会停在 2.32」，仅是当时的更新经历，不能分辨推送节奏和更新器故障。
- **限制**：授权回调为单条用户报告，回帖没给实际版本、系统、日志或最终结果；不能外推为 SSH 传输断开或重连失败。只读诊断可区分 SSH 已连接与授权未完成，不读取或搬运凭据。

## 5. CLI 1.1.3：资格检查报 EOF，网页仍可用

来源：[Linux.do #2753496](https://linux.do/t/topic/2753496)（2026-08-14，Exa 原文摘录）。

- 原文：「更新了，1.1.3」；报错为 `Eligibility check failed`，请求以 `EOF` 结束。发帖人称网页仍能用、CLI 不行，未试桌面 App；同帖另一位用户称也碰到类似问题，未给出相同版本和日志。
- **限制**：只能确认该用户遇到资格检查请求失败，不能说账号确实不符合资格，或直接归因于 IP、订阅或服务端。与第 1 条的流中断是不同阶段。

## 6. 用量：重置后，有用户感到 5 小时窗口比周窗口掉得快

来源：[Linux.do #3280057](https://linux.do/t/topic/3280057?tl=zh_CN)（2026-12-01，Exa 原文摘录）。

- 原文：「5小时很快就掉到了60了，但是周限还有90」。发帖人也说 5 小时用量消耗变快、周额度体感没变；同帖另一位只觉得 5 小时略快，周额度反而更耐用。
- **限制**：同帖多位自述，缺统一任务、实际 token、客户端版本和明确的原生取数口径。只能说明不同时间窗的用量易被混读，不能据此确认扣费错误、额度缩水或原因；应把本地 token 统计与服务端额度分开。

## 仍未查到 / 注意事项

- 已检索历史丢失、保存与迁移、会话磁盘占用、终端与 SSH 重连、更新与模块/安装、网络与用量。还看到早期重启后历史不可见、旧 IDE/代理环境下空闲后需重连的报告，未取得近期 App/CLI 同类故障的独立印证。未找到能把近期磁盘用量可靠归到**历史会话本身**的容量对照；浏览器录制、缓存和内存占用不作替代证据。
- 社区采集未登录、未操作交互页面或截图。没有采用反代、请求重放、绕额度、自动切号或非官方凭据处理方案。以下只用合成数据核对插件行为，未接触真实聊天和账号。

## 7. Google 一手来源与适用范围

Google 维护的 GitHub 问题库不等于 Google 已经确认了某个根因；这里按 issue 正文中的产品归类，不以仓库名猜。官方论坛上的帖子同样是发帖人的观察。下列 GitHub issue 的原文和状态于 2026-12-04 通过 GitHub API 核对。

| 来源 | 已核对的观察 | 对选题的约束 |
| --- | --- | --- |
| [CLI #1385，11-01](https://github.com/google-antigravity/antigravity-cli/issues/1385)；[Remote Control #2206，12-03](https://github.com/google-antigravity/antigravity-cli/issues/2206) | 有人只记得旧会话里的函数名或错误，不记得标题；另有用户报告 headless Remote Control 不索引正文。 | Max 已有正文搜索，应补自己的漏搜，不声称修复官方 CLI 或 Remote Control。 |
| [桌面升级后历史不可见，07-22](https://discuss.ai.google.dev/t/all-conversation-history-lost-after-updating-to-2-0/175829)；[CLI/桌面交叉导入 #1006，09-12](https://github.com/google-antigravity/antigravity-cli/issues/1006)；[CLI #1602，11-17](https://github.com/google-antigravity/antigravity-cli/issues/1602) | 现象可能是旧目录、索引记录改变，或空 SQLite 与非空旧格式并存；不是同一个故障。#1006 报告原会话数据库仍然存在。 | 先盘点和导出，不自动修索引、清库或合并 App、CLI、IDE 的记录。 |
| [Remote Hub SSH 流量，12-03](https://discuss.ai.google.dev/t/antigravity-remote-hub-consumes-gigabytes-of-ssh-traffic-due-to-unpaginated-trajectories-and-websocket-resync-loops/208929) | 用户报告 Windows 连 Linux，12-02 单日 SSH 进程流量 18.78 GB；作者将大头定位到官方 Hub 会话同步。 | 只能减少 Max 自己通过 SSH 请求的资料，不能将 18.78 GB 当作插件流量或承诺节省量。 |
| [桌面 2.37.0 #2202，12-03](https://github.com/google-antigravity/antigravity-cli/issues/2202)；[Windows App 后台任务被重启打断，11-19](https://discuss.ai.google.dev/t/frequent-language-server-crashed-exited-with-code-2-on-windows-v44-9-1-ls-2-33-0-interrupts-active-agents/202777)；[SSH 换网后任务中断（旧 IDE），01-30](https://discuss.ai.google.dev/t/how-to-keep-remote-ssh-sessions-alive-when-moving-between-networks/120155) | #2202 中已有流式输出失败，重启后新消息仍被记录却没有新答复；后两帖描述工作被中断的代价。 | Max 不强改官方运行状态，不重复执行不确定的命令，自己触发重启前先确认远端空闲。 |
| [远端登录超时，11 月](https://discuss.ai.google.dev/t/troubleshooting-fixing-antigravity-remote-ssh-sign-in-timeout-couldnt-reach-host-to-finish-signing-in/205611) | 该用户日志中授权回调已抵达远端，随后连接授权端点超时。 | 与 Linux.do 的「浏览器授权完回不去」对照：相同表象不一定同一原因。只记录阶段或可达性，不拿授权码、令牌或原始链接。 |
| [桌面 2.26.0 设置重置风险，10-25](https://discuss.ai.google.dev/t/desktop-app-settings-can-be-lost-or-reset-app-storage-json-is-rewritten-without-any-locking/192070) | 发帖人用配置副本验证了原生存储的竞争问题；未声称亲历能关联此原因的日常重置。 | Max 已有原子替换，故障不相同；需要修的是读坏配置后用默认值覆盖原件。 |
| [存储管理需求 #1479，11-09](https://github.com/google-antigravity/antigravity-cli/issues/1479)；[磁盘写满 #1290，10-19](https://github.com/google-antigravity/antigravity-cli/issues/1290)；[官方 CLI 更新记录](https://github.com/google-antigravity/antigravity-cli/blob/main/CHANGELOG.md) | 用户不知道 UUID 目录属于谁，担心清错。官方 CLI **1.5.19** 已有 `conversations list/clean`，**1.5.20** 增加 `conversations compact` 和备份处理。 | 不另写清理原生会话的工具；仅管 Max 自己的安装备份和生成物，不能用「没有索引」判断为垃圾。 |
| [桌面 2.37.0 的缓存与等待 #2183，12-03](https://github.com/google-antigravity/antigravity-cli/issues/2183)；[桌面 2.35.2 用量对照，11-28](https://discuss.ai.google.dev/t/quota-bug-regression-disproportionate-weekly-quota-drain-on-kv-cache-reads-cache-read-tokens-in-antigravity-google-ai-pro-local-telemetry-evidence-nov-25-28-2026/206490)；[CLI 用相同提示词比较模型 #2199，12-03](https://github.com/google-antigravity/antigravity-cli/issues/2199) | 用户要手算缓存、参考价格与不同时间窗的额度变化。它们不是同一个数，这些样本不能证明通用的计费公式。 | 优先纠正 Max 来源归属，提供可复核的本地数值，不宣称能纠正 Google 账单。 |

## 8. 最值得提交的十个非 UI PR

这些是相互独立的候选，不是要求一次完成的工程。保留原界面、快捷键、渲染脚本与外观；需要新入口时使用本地命令，或复用已有的后台服务和日志。

| 排名 | 最小交付与验收 | 现有接入点 |
| --- | --- | --- |
| 1. 长会话历史搜索不漏开头 | 优先命中近期文本；若尚有未扫的早期部分，用后台分块读取回补，返回原有结果格式。大于 8 MiB 的单会话中，开头的唯一错误码能搜到，不能把整档塞入内存或阻塞输入。 | [尾部读取](../lib/transcript-search.mjs#L19-L32)、[默认范围与结果](../lib/transcript-search.mjs#L170-L174)、[已有搜索入口](../packages/workspace-nav/service.mjs#L45-L57) |
| 2. 消失会话的离线找回 | 用户选择数据目录，只读对照会话库、摘要与文本记录；有可读正文才导出 Markdown 到新目录，只有旧二进制就列为「仍有文件，未能导出」。不写官方索引、不迁移账号、不保证恢复原会话。 | [已有记录发现](../lib/session-parser.mjs#L12-L45)、[Markdown 格式化](../lib/session-parser.mjs#L622-L630) |
| 3. SSH 会话未变不回传整份遥测 | 把是否有变化的判断移到 SSH 另一端；本机仍按原格式对页面回包。首次传全，重复查询只传小确认；有新轮次、执行状态变化或缓存失效时仍得到新数据。 | [SSH worker](../lib/ssh-remote.mjs#L298-L325)、[当前主机侧比对](../packages/telemetry/service.mjs#L131-L154) |
| 4. 本机与 SSH 不混记额度 | 按采样来自哪个主机选择账本和请求数据；远端无资料时宁可标未知。验收是本机 A、远端 B 轮流刷新，两端互不污染，现有面板不用动。 | [采样入口](../packages/telemetry/service.mjs#L284-L295)、[账号时间线](../lib/quota.mjs#L143-L149) |
| 5. SSH 自动配置不给忙碌主机重启 | 仅影响 Max 为应用环境变更而触发的自动重启。远端有工作，或不能确认所有任务已空闲，就保留现有连接，推迟生效；不新建确认弹窗。 | [自动重启分支](../packages/ssh-remote/window-relay.mjs#L570-L595)、[本机已有的空闲判断原则](../lib/memory-booster.mjs#L674-L690) |
| 6. 配置读坏时拒绝用默认值覆盖 | 区分首次运行（文件不存在）和现有文件损坏或读失败；读取可暂用默认值，保存不可覆盖原件，沿用现有错误通道。坏文件字节应保持原样，新用户仍能正常保存。 | [Max 设置存储](../lib/settings.mjs#L359-L379) |
| 7. 断流后出一份「停在哪一步」报告 | 按需离线汇总最后一次回复、最后有结果的工具、只有开始没结果的工具，以及 EOF、重启等已记录事件；证据不足就写未知。不要自动重发问题、重跑命令或改 `RUNNING`。 | [错误分类](../lib/progress.mjs#L53-L75)、[逐轮解析](../lib/session-parser.mjs#L140-L169) |
| 8. 盘点 Max 占用，安全回收旧安装备份 | 默认只列 Max 安装备份、索引和生成的附件分别多大；显式回收只处理可验证归属且不再用于回滚的旧安装备份，跳过原生聊天、仍可被引用的附件和当前回滚副本。 | [安装备份生命周期](../lib/lifecycle.mjs#L237-L281)、[文档生成物位置](../packages/chat-flow/doc-compactor.mjs#L353-L369) |
| 9. SSH 登录故障按阶段诊断 | 通过已有连接和明确的日志标志区分 SSH 未通、远端 HTTPS 不可达、授权回调有无证据；没有探测工具就记未知，不报成功、不重试登录、不记录凭据。 | [远端连通性探测](../packages/ssh-remote/remote-max.mjs#L150-L159)、[现有错误出口](../packages/ssh-remote/remote-max.mjs#L188-L196) |
| 10. 导出可复核的本地用量对账单 | 用户指定时间段和范围，导出本地请求、未缓存输入、缓存读取、输出、参考费用及已观测的 5 小时/周额度窗口，不导出提示词或账号标识。没有前后采样就留空；参考费用不是账单。 | [独立的请求统计](../lib/analytics.mjs#L11-L55)、[额度采样与检查点](../lib/quota.mjs#L176-L227)、[费用汇总](../lib/dashboard.mjs#L229-L267) |

## 9. 隔离核对结果与边界

- **长会话搜索**：生成 9.01 MiB 的合成会话，头尾各放一个唯一词。默认查开头命中 0、结尾命中 1；对照组允许读完整文件后，开头命中 1。没有扫描用户历史。
- **SSH 遥测传输**：用项目的真实远端 worker 在本机子进程读取 20 轮合成会话。第二次带首次结果的输入指纹查询，仍返回 20 轮；两次结果序列化后均为 9,947 字节（不含协议外层）。没有连接 SSH；这不是线上流量基准。
- **本机与 SSH 额度**：同一基线的上一轮模拟中，本机 A 和模拟 SSH 主机 B 各刷新一次，B 被写入本机时间线和额度样本，远端请求记录读取次数为 0。这证明插件的记账路径有问题，不证明服务器扣错额度。
- **配置读坏**：临时文件中保留了一段被截断的人民币设置；只改语言后保存成功，但旧文件被覆盖、新文件币种为默认美元。未读写任何真实设置。
- 其他项为一次资料与静态代码对照，不是所有平台的复现结论；未安装插件、连接真实服务器、改产品代码或开 PR。
