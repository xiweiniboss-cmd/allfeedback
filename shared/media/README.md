# 下载和解析的共享模块

将 allfeedback 和九个有仓库的在役站点放在同一目录。可选加入 X（xxiazaibykele）、Threads（threadsjiexi）仓库和 bilibilitest 快照。两个可选仓库均需先执行 npm ci。X 仓库以 public/ 为发布目录，旧版静态快照仍可在根目录检查。使用 Node 24、Bash 4.4 以上和项目各自锁定的依赖。首次启用媒体可靠性模块时需要 shared/migrations/2026-12-20-reliability.sql 中的表。日常同步仅改本地文件。

在 allfeedback 仓库中运行以下命令。默认检查差异，只有带 --write 才会写入。

    node shared/media/sync.mjs --write
    node shared/media/sync.mjs
    node --test shared/media/sites.test.mjs shared/backend/sites.test.mjs
    bash shared/media/release.sh

shared/media/client.mjs 是六站 RedFox 调度、时限、续签和共享预算的原件。shared/backend/sync.mjs 维护 alljiexi/budget/client.mjs 和五个 Pages Worker 的同一段代码，还同步带有同名标记的解析准入、统计、下载代理和管理面板。quota.js 将日上限和成功次数按同一个北京时间日期返回。只有小红书使用 xhs-ranking.js。

下载分片校验由 shared/backend/media-range.js 同步。各站保留自己的来源、授权和超时规则。只有区间、长度和编码一致的 206 响应才能交给下载器，越界的 416 响应保留文件总长度。TikTok、Instagram 和微博的上游接口各自独立，不会被 RedFox 客户端覆盖。

shared/media/parse-fetch.js 负责解析去重和续签，shared/media/disk.js 提供本地暂存，video-save.js 是浏览器入口。shared/frontend/sync.mjs 分发公共资源，桌宠脚本原件为 shared/pet-chat.js。修改资源时同时更新使用它的 HTML 版本号。独立站 X 的静态文件也在前端检查范围内。同步时保留独立加载器和不含续签功能的下载脚本，发布步骤与其他项目分开。

审核各仓库变更、核实部署基线和数据库后，再决定是否发布。release.sh 默认只做检查和构建。显式添加 --publish 会按脚本中的清单依次推送主分支，跨仓库发布无法保证原子性。若中断，需要核实各站实际生效的版本。

## 计数和安全边界

* 解析复用仅限当前页面、同一个输入的成功响应，最多 65 秒且不跨北京时间零点。续签凭据绑定访问来源、站点、IP、输入及日期，最多一小时，原子消费一次，不连续发放。满额时可以使用有效续签凭据，刷新仍需通过站点原有验证。共享预算上限、网络变化、过期或上游错误可能导致失败。上游调用仍可能收费。
* 仅在服务商已明确确认顶层实际扣费字段、单位为积分时配置 REDFOX_RECEIPT_FIELD。未确认的调用保留待核状态。后台可按北京时间核对已结束日期的站点账单，同一天的账单替代回执合计。成功解析数不含续签。这里的报告不会改变预算开关或账本。
* 浏览器仅上报事件类型和耗时。任务就绪属于可观测的前端结果。转交系统下载无法确认完成。使用文件选择器且写入成功才计入磁盘完成。跨刷新继续要求支持安全上下文、文件选择器、IndexedDB 和 Web Locks，以及同一链接、强 ETag 和正确的 206 响应。暂存明文视频块，以链接摘要索引，成功或手动清除时删除，24 小时过期后在下次访问时清理。
* 五分钟检查一次最近三个完整窗口，失败率达到 40% 或超过 8 秒的比例达到 50% 时告警，至少需要五个样本。调用量和已确认成本按前一小时折算，达到三倍且样本足够时告警。后台展示近一小时异常。客户端样本不参与服务端路由和结算。

## v9 失效下载恢复

页面在验证前调用 `JxParseFetch.begin(请求输入)`，传入 URL 参数或 POST 的 url 字段将使用的字符串。返回 null 时终止操作。验证后先检查 `op.current()`，只通过本次操作的 `op.fetch` 发送一次。读取响应后再次检查归属，最后调用 `op.finish()`，验证失败和取消也要结束操作。程序化改写输入时触发 input 事件或立即调用 `JxParseFetch.edited()`。自定义下载在开始时保存 `JxParseFetch.download()` 返回的通知函数，异步结束时用它报告 ready、expired 或 failed。

普通解析的 `X-Jx-Server-Time` 与 `X-Jx-Valid-For` 以同一次服务器毫秒时间为准。浏览器从请求开始计时，取墙钟和单调时钟的较大耗时，扣除 2 秒余量，按北京时间零点截断。日期不符、时钟回退、两种耗时相差超过 2 秒或缺少服务端时间时放弃恢复。服务器仍独立校验并原子消费。

只有在调用 mediaTask 之前的验证拒绝分支可以使用 mediaUnconsumed。点击恢复后，尚未发送时可取消，发送后立即视为未知。只有明确的 `X-Jx-Renew-State: unconsumed` 与完整错误响应允许在原期限内再次手动尝试。刷新成功由 `X-Jx-Refreshed: 1` 确认，无后继凭据。其他失败不恢复，也不自动调用普通解析。本站次数和上游账本继续独立结算。

在十个同级仓库中执行 `node --test allfeedback/shared/media/sites.test.mjs` 可独立检查九站入口。该检查已加入 release.sh。同步脚本维护共享副本，页面接入和验证门禁仍由各站维护。审核时同时检查站点脚本的版本引用。

shared/embedded 下的聊天和解析记录模块面向六个内嵌脚本的站点。它们依赖各站的 ipLimitKey 和原有聊天表结构。小红书通过 trace 传入失败信息，微博通过 isPreview 传入 Workers 预览域判断。TikTok、Instagram 和可选的 Threads 只同步 `shared chat write` 和 `shared chat range` 标记内的读写逻辑，保留各自的导入和会话校验。附件范围读取源文件是 `shared/chat-range.js`，同步时同时更新总入口和 X 的独立副本。首条消息、建会话和摘要更新由 D1 一次提交，附件写入失败不会建会话。运行 `node --test shared/embedded/chat.test.mjs` 可检查失败回滚、范围读取与附件保护。不要用旧 pf-sync.mjs 把带有独立导入或其他表结构的模块直接覆盖进去。

微博的全站定时任务已迁入独立配置。请先按微博仓库的说明切换定时任务。遗留 B 站、X 和 Threads 参加本地检查与测试。三者不在此脚本的推送列表中，使用各自的发布流程。

## 本地验收与页面结构

- 锁定依赖分别位于 insjiexi、youtubejiexisite 和可选的 shared/browser。预先在各目录执行 npm ci。YouTube 可选格式测试需要 yt-dlp。
- 运行 release.sh 后，使用 `bash shared/media/verify-cloudflare.sh` 检查本地隔离的多站账本、Pages Functions 和 Workers 试构建。使用 `node shared/browser/verify.mjs` 运行 Chromium 检查。可以用 CHROMIUM 指定本机可执行文件。
- 默认洛茜布局的真实表单直接在初始 HTML 里。切到其他皮肤时，coast.js 根据 `template[data-coast-home]` 移动相同节点。修改表单时保留这些位置标记。公共标签由 frontend/coast-label.html 提供。小红书沿用自己的原生布局。
- 总入口卡片和图标规则从 alljiexi/public/sites.mjs 生成。可单独运行 `node ../alljiexi/scripts/sync-sites.mjs --write`。整个站群同步也会检查这些产物。
- 季节公告的加载时间由 frontend/season.js 控制，结束后不再发起新请求。活动结束后可以一起清理公告资产、HTML 标记、同步清单和后端的时间判断。
- 未哈希的公共图片和字体在各站保留一周缓存，更新时同步调整版本或路径。海岸标题字体为 Noto Sans SC 子集，保留字体许可。独立域名继续各自托管资产。

## Pages 静态发布范围

抖音、快手、小红书、B 站和 TikTok 的构建命令为 `node build-pages.mjs`，输出目录为 `dist`，项目根目录不变。构建脚本来自 `shared/frontend/build-pages.mjs`。新增公开资源时更新这里的清单并运行同步检查。部署时单独打包 TikTok 根目录的 `functions/` 及其依赖，另外四站在输出目录保留 `_worker.js`。测试、夹具、开发文档和服务端模块留在仓库。使用 `node --test shared/frontend/sites.test.mjs` 检查重复构建和发布内容。

X 站与旧版 B 站分别维护自己的皮肤加载脚本。旧版 B 站也单独维护 `skins.css` 和 `closure-motion.js`。共享同步会跳过这些文件和该站未使用的静态背景、桌宠图片。源仓库未包含这两个直传站时，检查会跳过对应快照。
