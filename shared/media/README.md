# 下载和解析的共享模块

在同一目录放置十个 Git 仓库，使用 Node 24、Bash 4.4 以上和项目各自锁定的依赖。首次启用先将 shared/migrations/2026-12-20-reliability.sql 应用到共用的 PARSE_DB。脚本默认只检查，不推送。

从包含 sites 和 direct 的上级目录运行以下命令。direct 可替换为五个独立部署站点的源码快照路径。没有快照时去掉第二个路径和 DIRECT 环境变量。

    node sites/allfeedback/shared/media/sync.mjs sites direct --write
    node sites/allfeedback/shared/media/sync.mjs sites direct
    DIRECT="$PWD/direct" bash sites/allfeedback/shared/media/release.sh

server.js 提供时限、续签和路由评分。client.mjs 包含上游调度和预算。monitor.js 由微博 Worker 的五分钟定时器执行。disk.js 提供本地暂存。video-save.js 包含浏览器公共入口。只编辑这些原件，先同步，再检查各站差异。发布浏览器改动时同步更新 sync.mjs 中的资源版本号。独立站不会注入受额度管理站点的解析逻辑。

审核并提交各仓库变更、确认线上基线和数据表后，给 release.sh 增加 --publish 即可执行全量测试、构建、检查分支并依次快进 main 和推送。Git 连接的项目会触发云端构建。脚本不会强推。跨仓库推送不具备事务性，中断后先检查已推送清单和实际生效版本。五个直接上传项目需比对原部署的文件清单和绑定，再单独发布。回退前端和 Worker 可以保留新增统计表。

## 计数和安全边界

* 解析复用仅限当前页面、同一个输入的成功响应，最多 65 秒且不跨北京时间零点。续签凭据绑定访问来源、站点、IP、输入及日期，最多一小时，原子消费一次，不连续发放。刷新仍需通过站点原有验证，额度上限、网络变化、过期或上游错误可能导致失败。上游调用仍可能收费。
* 仅在服务商已明确确认顶层实际扣费字段、单位为积分时配置 REDFOX_RECEIPT_FIELD。未确认的调用保留待核状态。后台可按北京时间核对已结束日期的站点账单，同一天的账单替代回执合计。成功解析数不含续签。这里的报告不会改变预算开关或账本。
* 浏览器仅上报事件类型和耗时。任务就绪属于可观测的前端结果。转交系统下载无法确认完成。使用文件选择器且写入成功才计入磁盘完成。跨刷新继续要求支持安全上下文、文件选择器、IndexedDB 和 Web Locks，以及同一链接、强 ETag 和正确的 206 响应。暂存明文视频块，以链接摘要索引，成功或手动清除时删除，24 小时过期后在下次访问时清理。
* 五分钟检查一次最近三个完整窗口，失败率达到 40% 或超过 8 秒的比例达到 50% 时告警，至少需要五个样本。调用量和已确认成本按前一小时折算，达到三倍且样本足够时告警。后台展示近一小时异常。客户端样本不参与服务端路由和结算。

## v9 失效下载恢复

页面在验证前调用 `JxParseFetch.begin(请求输入)`，传入 URL 参数或 POST 的 url 字段将使用的字符串。返回 null 时终止操作。验证后先检查 `op.current()`，只通过本次操作的 `op.fetch` 发送一次。读取响应后再次检查归属，最后调用 `op.finish()`，验证失败和取消也要结束操作。程序化改写输入时触发 input 事件或立即调用 `JxParseFetch.edited()`。自定义下载在开始时保存 `JxParseFetch.download()` 返回的通知函数，异步结束时用它报告 ready、expired 或 failed。

普通解析的 `X-Jx-Server-Time` 与 `X-Jx-Valid-For` 以同一次服务器毫秒时间为准。浏览器从请求开始计时，取墙钟和单调时钟的较大耗时，扣除 2 秒余量，按北京时间零点截断。日期不符、时钟回退、两种耗时相差超过 2 秒或缺少服务端时间时放弃恢复。服务器仍独立校验并原子消费。

只有在调用 mediaTask 之前的验证拒绝分支可以使用 mediaUnconsumed。点击恢复后，尚未发送时可取消，发送后立即视为未知。只有明确的 `X-Jx-Renew-State: unconsumed` 与完整错误响应允许在原期限内再次手动尝试。刷新成功由 `X-Jx-Refreshed: 1` 确认，无后继凭据。其他失败不恢复，也不自动调用普通解析。本站次数和上游账本继续独立结算。

在十个同级仓库中执行 `node --test allfeedback/shared/media/sites.test.mjs` 可独立检查九站入口。该检查已加入 release.sh。同步脚本维护共享副本和 video-save.js 版本，页面接入和验证门禁仍由各站维护。审核时同时检查站点脚本的版本引用。
