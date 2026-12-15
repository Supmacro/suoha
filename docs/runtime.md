# SUOHA V2 运行说明

## 本地运行

使用 Node 24 和 pnpm 12.5.1。在仓库根目录运行下列命令。后端直接运行 TypeScript，SQLite 使用 Node 内置模块。

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
pnpm start
```

工作台位于 /research/，原雷达仍位于 /，共享 8686 端口。前端修改后执行 pnpm run build，开发时可运行 pnpm dev 监听服务端变动。Edge 端到端测试默认连接 8789 端口，需要单独在该端口运行服务并联网。可通过 BASE 修改测试地址。测试会实际生成回测记录，建议给测试服务设置独立 RESEARCH_DB 并关闭模型配置。

## 分层和数据

- apps/server 使用 Fastify 处理研究 API，原有路由、行情采集、SSE 和 18 类异动仍由 server.js 与 lib 提供。旧客户端继续使用原有消息格式。研究端通过 EventSource 和定期查询恢复页面状态。
- apps/web 使用 Vue、Pinia、Vite、ECharts。packages/research 包含因子、评分、条件和成交模型。apps/mobile 提供内置工作台资源的 Capacitor 应用。
- 业务库默认保存在 data/research.sqlite，可设置 RESEARCH_DB。records 以类型和主键保存策略版本、日快照、复盘与报告，signals 以交易日、策略、版本和股票去重。备份前先停服务，并保留 SQLite 的 WAL 文件。不要将数据库或密钥放入 public。
- 同一交易日滚动更新一份市场快照。以行情日期和指数时间识别收盘，默认每分钟及题材刷新时写入。完整收盘资料需保持服务在收盘后运行。本机只保留从实际采集开始的历史，未接入退市库或历史交易日历。相邻工作日之间出现缺口时暂停晋级计算，因此节假日后可能缺一日。观察高度从连续采集首日算起。
- 情绪由上涨占比、涨跌停比例、封板率和昨日涨停表现合成。题材按涨幅、净流入占比、样本上涨比例、领涨表现、样本涨停占比、五日涨幅计分，缺少因子的权重按比例重分配。生命周期为规则估计。只有原雷达预载的热门题材参与股票关联，每个题材预取最多 200 只，成交额偏高的标的可能占比更大。打开详情会另外拉取更多成分，避免用户浏览行为改变实时策略输入。观察梯队按涨停高度、成交额排序。

## 策略与回测

策略实验室支持修改规则 JSON、启停、另存和载入旧版条件。有效字段见 GET /api/strategies/fields。条件可包含 AND、OR、数值或字段比较、between、crossUp 和 crossDown。offset 取 0 到 60，0 指当前时点。缺失因子不会通过对应条件。以下条件表示收盘价上穿 MA20 且昨日涨幅在指定区间。

```json
{"type":"AND","children":[{"field":"close","operator":"crossUp","value":"MA20"},{"field":"pct","operator":"between","value":[-3,3],"offset":1}]}
```

实时监控扫描有效非 ST、非新股，技术指标按队列加载题材前 30 的领涨股、观察梯队前 20 与最多 100 只监控股，缓存上限 200。历史条件在实时模式使用日 K 技术数据，不含过往市场与题材快照。同一股票同一策略版本每日记录首次命中。信号页面显示最近 300 条。

回测采用单股日线，收盘产生信号，下一交易日开盘尝试买入，最早再下一日卖出。持有期为交易日数，收盘止损次日尝试退出。买入以 100 股为单位，佣金每侧最低 5 元，税费、比例、滑点均使用小数。开盘涨停放弃买入，开盘跌停延迟卖出，无量不成交。期末持仓按收盘价计入权益，胜率只计算平仓交易。基准为同股区间持有。年化按 250 日估算，不适合短样本。

腾讯前复权日线失败后回退新浪。仅使用接口可提供的日期范围。没有历史收盘快照时不使用今天的题材、资金或情绪倒填；量比在无归档时按前五日均量估算。当前板块涨跌幅规则、复权价格、特殊交易单位和历史制度差异均可能造成偏差。当前 ST 和无涨跌幅限制股票不接受回测。尚不支持历史全市场组合回测、取消长任务或交易接入。

## 远程访问与移动端

默认仅本机。外网部署前设置高强度 SUOHA_PASSWORD，通过 HTTPS 访问，用户名 suoha。当前为共享单用户 HTTP Basic 登录，无多租户隔离。Dockerfile 构建后需挂载可写的 /app/data 并传入密码。Nginx 示例见 docker/nginx.conf。避免直接暴露 HTTP 端口。

执行 pnpm run mobile 重新构建工作台并同步原生工程。工作台资源随包分发，行情与策略需要可访问的服务器。打开应用后填写可信的 HTTPS 服务根地址和服务密码，用户名固定为 suoha。应用只记住地址，密码仅在内存中使用。移动端通过原生 HTTP 客户端访问接口，每 15 秒刷新。应用标识为 com.supmacro.suoha，版本 2.0.0（20000）。

Android 使用 JDK 21、Android SDK 36、Build Tools 35.0.0 和 Gradle 8.14.3。在仓库根目录运行以下命令（PowerShell 7）。先把 JAVA_HOME、ANDROID_HOME 和 PATH 指向本机工具。项目内本次构建的独立工具位于 .mobile-build。签名脚本首次运行会创建新密钥，如需沿用已有签名，请先核对密钥。

```powershell
pnpm run mobile
gradle -p apps/mobile/android :app:assembleRelease :app:bundleRelease
./apps/mobile/sign-android.ps1
node apps/mobile/ios-export.mjs
```

输出在 dist-mobile。安装 Android 版使用 APK。AAB 用于商店上传。签名文件位于当前用户 LocalAppData 下的 SUOHA/signing，请妥善备份。密码文件通过 Windows DPAPI 保护，绑定当前 Windows 用户和机器，迁移前请在原账户下安全导出。请勿将签名材料或密码发给他人。Android USB 调试可在授权设备连接后执行 adb reverse tcp:8686 tcp:8686，然后在应用输入 http://127.0.0.1:8686，断开后需重新连接。普通手机不能直接使用电脑的 localhost。

iOS 导出 ZIP 内置两份插件的 Swift 源码。请在 Mac 上打开 App.xcodeproj，联网解析 Swift 包、选择签名团队后归档。未配置推送的安装包默认隐藏推送按钮。完成下面的凭据配置后，设置 VITE_MOBILE_PUSH=1 并重新构建。

- Android 在原生 app 目录放入匹配应用的 google-services.json，服务器的 FCM_ACCOUNT 指向服务账号 JSON 绝对路径。
- iOS 在 Xcode 配置签名与 Push Notifications 能力。服务器设置 APNS_KEY 为 p8 路径，另设 APNS_KEY_ID、APNS_TEAM_ID。开发环境使用 APNS_SANDBOX=1。
- 在原生工作台底部主动开启或解绑通知。当前仅推送策略首次命中摘要。需在具备签名和真实凭据的设备上验证授权、后台收件和点击跳转。

## 研究助手

默认使用本地规则摘要。配置 AI_URL、AI_KEY、AI_MODEL 后，用户提交问题才会向指定的兼容聊天补全接口发送问题、当日市场摘要、热门题材、观察龙头、近期信号样本及来源。AI_URL 需包含完整 HTTPS 路径。复盘笔记不发送。模型输出仍需核对，无法替代交易判断。

## 后续范围

原始设计见 V2-design.md。未完成的生产能力包括完整历史数据仓库、逐笔封板质量、全市场技术因子覆盖、组合回测与任务队列、多用户令牌刷新、推送重试和多事件订阅、离线缓存与生物识别、自动策略生成及样本外验证。原生签名、通知、模型、容器和 CI 需在对应环境联调。