# 漫画

漫画与视频共用同一套源体系与页面版式，只是源包类型不同：底栏/侧栏「漫画」一格
（视频相关格之后、「我的」之前），不依赖激活的视频源。无视频源时引导页有
「先看漫画」入口；导入过漫画源后 `SourceGate` 直接放行进 App。

## 事实来源

- 前端：`src/features/manga/`（`Manga.tsx` 发现/详情/阅读器/源切换/源管理，
  `api.ts` 归一化，`storage.ts` 偏好/收藏/进度，`manga.css` 只留漫画独有样式）。
- Rust：`src-tauri/src/source/manga.rs`（导入、存储、调用），
  manifest 扩展在 `src-tauri/src/source/manifest.rs`。
- 导航：`src/shared/model/store.tsx` 的 `Tab`/`Page`（`manga` 格、
  `mangaDetail`/`mangaReader` 栈页），`src/app/App.tsx` 接线。
- 示例源包：仓库 `sources/manga/`（三个源包 + `subscription.json`），
  不打包进 App，用户粘贴订阅链接导入。

## 源格式（与视频源同一包格式）

- 漫画源就是 `SourcePackage` v1，manifest 多三个字段：
  `kind: "manga"`（缺省 `"video"`）、`adult: boolean`、`tags: string[]`
  （最多 16 个、每个不超过 32 字）；`capabilities.manga: true`。
  校验与视频源同一入口（`validate_package`）：漫画核心为
  `kind=manga && capabilities.manga && capabilities.search`，
  不要求视频的选集/播放能力。`scripts/lib/source-preflight.mjs` 同步校验。
- 视频源导入（`source/store.rs`）遇到 `kind=manga` 包拒绝并提示去「漫画源」导入，
  反之漫画导入只收漫画包，互不串入对方列表。
- 导入输入形状与视频源一致：远程 URL、源包 JSON、`hghubx-src://` 分享码
  （共用 `decode_package_input`）、多源 bundle `{bundleVersion, sources:[...]}`
  （只收漫画包）、订阅 `{sources:[{url, kind}]}` 或裸 URL 数组
  （一层链接、最多 64 条、非漫画 kind 跳过）。不内置任何源站地址。
- 源包存 `<app_data_dir>/manga_sources/<id>.json`（完整 `SourcePackage`），
  不进视频源列表。成人标记以 manifest `adult` 为准；「显示成人源」开关在
  漫画源管理里，默认显示（用户自己的订阅）。
- 调用走既有 QuickJS 沙箱（`invoke_source_with_ctx`）：`host.fetch`
  同步请求、只许 manifest `network.origins` 的 HTTPS 白名单，
  `host.htmlQuery` 返回原始属性值。方法白名单
  `home`/`category`/`search`/`detail`/`pages`，入参永远传对象，
  `pages` 固定三字段全填 `{id, mangaId, chapterId}`。同一源调用串行化，
  单次超时 20 秒；全局状态不跨调用保留。
- 返回契约：`home({}) -> {items, categories, sections?, hasMore}`，
  `sections` 为站点真实分区（无分区只给扁平 `items`，不编造）；
  `category({id, page})` / `search({keyword, page}) -> {items, hasMore}`；
  `detail({id}) -> {title, cover, author, desc, tags, status, latestChapter, chapters}`
  章节为阅读顺序（第一章在前）；`pages(...) -> {images:[绝对 HTTPS URL]}`。
- 旧 iDuanJu 插件垫片已移除、不留双轨：升级后 `list_packages` 发现
  旧格式文件（非 `kind=manga` 源包）直接删除，不残留僵尸条目；
  书架/进度在前端按源 id 存，改写源沿用旧 id，收藏与进度保留，
  用户只需重新导入一次新订阅链接。

## 界面（对照视频侧）

- 发现页套视频分类页版式：标题行（「漫画」+ 分类数 + 右上角当前源切换胶囊
  `ios-source-pill`，与 `ActiveSourcePill` 同样式）、Hero 轮播
  （`CategoryHeroCarousel`，当前源首页前 7 条、至少 3 条才显示，
  封面经新增可选 `coverSourceId` 走漫画源图片策略，视频侧不传、行为不变）、
  带图标的频道 chips 行（`CollectionLinks`/`CollectionLink`，永远一行横滑
  不换行，图标按频道名语义对位：最新/更新=时钟、热门/人气=火焰、榜=奖杯）、
  分区横滑行（`ios-channel-heading` + 「全部 >」+ `HorizontalShelf`，
  卡片 `MediaCard`，角标按视频卡位置：左上状态、右上评分、左下话数、
  右下人气，源没有的字段不编造）。chips 与分区一一对应同名同数：
  源有真实 `sections` 用分区做频道；只有分类时分类即频道，分区预览
  对照视频分类页懒加载（IntersectionObserver + 串行队列，首屏前几个
  直接入队），失败分区单独显示错误与重试；点 chip 与点分区「全部」
  都进同一频道网格（对照视频侧点 chip 进频道页）。Hero 徽标为频道名，
  简介优先源 `desc`、没有才退作者。页尾「— 已展示全部频道 —」
  与视频分类页同收尾。
  分类/网格视图用 `ios-media-grid`/`is-wide`（与视频页同一列数规则），
  分类行永远一行横滑。
- 「切换漫画源」sheet 对照「切换视频源」：最近使用 chips（偏好
  `recentPluginIds`）、搜索漫画源、分组 chips（源 `tags` + 成人分组）、
  源卡片（`SourceIconBadge` 首字图标、名称+版本、标签、✓使用中）、
  底部「管理漫画源」按钮。视频源卡片的盾牌（站点访问）按钮无漫画等价功能，
  不做假按钮。
- 管理入口与视频源一致：切换 sheet 底部 + 设置。设置左栏「源与连接」分组里
  「漫画源」与「视频源」同级并排（`settingsSearch.ts` 的 `mangaSources` 组，
  紧跟 `sources`）；宽屏右栏内嵌管理组件（对照视频源内嵌 `SourceManager`），
  移动端行点击打开同一管理 sheet。设置行摘要与视频源同形：当前源名+版本。
  管理页逐项对照视频源管理（`SourceManager`）同结构同类名：已安装计数+
  「导入漫画源」/「批量管理」按钮、工具行（管理分组/一键检测；站点 Cookie
  是视频源账号体系、漫画无等价物不放假按钮；局域网互传/扫码走视频源
  传输通道、漫画包会被拒，同样不放）、搜索已安装漫画源、分组下拉
  （全部/成人/用户分组/源标签）+管理分组（用户在漫画侧自己建的分组，
  存偏好 `groups`，不预置任何标签/分组）、源行启用/停用/测试/…菜单
  （移除在菜单里，二次确认）、批量勾选移除、测试跑 `home` 显示
  通过毫秒与条数。导入卡默认收起、点「导入漫画源」展开（无源时常显），
  粘贴/文件按钮、导入到分组行、文本框默认空不预填不记忆上次输入，
  导入/取消按钮与视频侧同形。成人显隐开关放在当前源卡片内
  （对照视频侧自动选线行位置），不单独占块。漫画源不内置：
  App 包内无漫画源包/订阅地址，源只能用户自己粘贴导入。
- 漫画页标题行只留与分类页对应元素（标题+分类数+源胶囊），无搜索图标、
  无发现/书架分段。漫画搜索并入现成搜索页：结果类型分段多一个「漫画」
  （视频/帖子/漫画），跨全部可见漫画源串行搜、按源分组分区展示
  （对照跨源搜索的源组织），卡片同 `MediaCard` 网格，点结果进漫画详情；
  搜索范围 pills 是视频源范围，漫画类型下隐藏。
- 历史/收藏并入「我的」现成体系，不另设书架：收藏页类型 pills 多「漫画」，
  历史页同款类型 pills（视频/漫画），漫画卡片同网格、带源名标记，
  历史点开直达阅读器断点、收藏点开进详情，漫画历史可整清。
  数据键与旧书架相同（收藏/进度原地生效，无迁移、不丢数据）。

## 图片

封面与阅读页图片走既有 `/img` 路由，`sid` 传漫画源 id。
`source::source_media_policy` 查不到视频源策略时回退 `manga::media_policy`，
由源包 manifest 经共用 `SourceMediaPolicy::from_package` 构建
（`media.imageHosts`/`imageHeaders` 的 Referer 等与视频源同规则）。
阅读器竖滑模式图片 `loading="lazy"` + `content-visibility` 限解码量，
单图失败可点按重试。共享 `Img` 渲染 `absolute inset-0` 图片框，
详情封面父容器必须 `position: relative`（2026-12-31 真机回归，
见 `docs/lessons.md`）。阅读器是栈页，App 底栏在阅读页自动隐藏。

## 前端状态

- 偏好 `hghubx_manga_prefs_v1`（成人显隐、阅读模式、当前源、最近使用源、
  用户分组 `groups`），
  收藏 `hghubx_manga_favorites_v1`，进度 `hghubx_manga_progress_v1`
  （按 `pluginId|mangaId`，竖滑存滚动比例、翻页存页码），
  进过漫画标记 `hghubx_manga_entered_v1`。收藏/历史在「我的」里以类型
  分类呈现，不混入账号收藏模型。

## 失败行为

导入失败、订阅无漫画源、源不存在、超时走 `error.manga*` / `error.sourceIsManga`
语义键（已登记 `backendKeys.ts`）；源抛出的错误去掉 `SRC_RUNTIME:` 等内部前缀后
原样展示源给出的原因。列表/详情/阅读页失败都有明确错误与重试入口，
不空白转圈、不缓存失败结果；前端调用 30 秒超时兜底。

## 验证

- 前端 `node scripts/typecheck.mjs`、`node scripts/check-i18n.mjs`、
  `node scripts/check-i18n-packs.mjs`、`node scripts/check-doc-links.mjs`。
- 三个改写源在 Node 模拟宿主（同步 `host.fetch` + `host.htmlQuery` 原始属性 +
  origins 白名单强制）下真实请求跑通 home→category→search→detail→pages
  与首图/封面；源包经 `validateSourcePackage` preflight 校验。
- Rust 编译与真机图片/手感/侧载安装待 CI 与真机验证（常驻回归待核实，
  新增测试须先经维护者同意）。

## 3.10.9 对照修正

逐元素对照视频侧：chips 居中一行横滑、Hero 更新文案去重与副信息回退、
卡片副标题用真实作者/分类/标签、管理页标题「漫画源」+链接图标+宽屏
720 Modal、工具行只留一键检测（管理分组只在下拉旁）、成人是属性徽标
不是分组（切换/筛选不再出现成人分组）、显示成人源为独立设置行、
搜索页类型分段打开即见（此前只在提交后出现）、详情页主题变量修正
（此前用了不存在的 CSS 变量导致白底白字）。源包带 updateUrls，
管理页「…」可检查更新；记住上次订阅地址可一键更新订阅（不预填）。
视频侧页面零改动，分类页表现不变。

## 3.10.10 对照修正

设置页漫画源逐处对视频源：内嵌容器照 SourceManager `px-5 py-4`
（此前无内边距、内容贴卡边），管理弹窗 body `p-4`；源行标签用
`src-badge-group` 胶囊（此前裸
`src-badge` 无底色）；导入卡内嵌样式照视频源。视频侧零改动。
搜索页漫画分段下：占位文案改「搜索漫画…」、右上角源胶囊换漫画源
（点开切换漫画源/管理漫画源，照漫画页胶囊）、源范围 pills 隐藏、
热搜榜/热门题材/作者/榜单入口等视频专属区块隐藏（搜索历史保留），
分段未选中文字用 `text-on` 保证清晰。漫画主按钮文字色照视频
`.ios-button-primary` 用 `--p-on-primary`（此前 `#fff` 配近白
`--p-primary` 白底白字）；页尾注改 `--p-dim` 令牌。
成人标记全套撤除：源行无成人徽标、无显示成人源开关、无成人筛选，
源包 `adult` 字段只保留数据、界面不展示不筛选，漫画源默认全部显示；
相关 i18n 键删除。分组只来自用户自建：切换 chips 与管理下拉只有
「全部」+用户分组，源标签不再生成分组（源行只显示源自身真实标签，
重新导入订阅后旧预置标签消失）；无用户分组时工具行照视频侧放
「管理分组」+「一键检测」两半，有分组时下拉旁管理分组、工具行
只剩一键检测。

## 3.10.11 对照修正

管理弹窗根节点补 `src-panel-root`（照 SourceManager body）：overlays
据此加 `ios-dialog-wide`，弹窗与视频源同宽（此前漫画弹窗约六成宽）。
漫画 hero 副信息用真实字段兜底（作者/状态/分类/标签/备注），不再
留空导致圆点与封面位置上移；源胶囊与分类页同一 SourceIconBadge，
源站 favicon 拉到即显示、无则同款层叠图标兜底。

## 3.10.12 对照修正

切换/管理弹窗宽度改反修正：`src-panel-root`（overlays 据此加
`ios-dialog-wide`）只在管理漫画源弹窗根节点（照 SourceManager
body），切换漫画源照 SourceQuickSwitcher 不带此类。预览量像素：
视频与漫画均为切换 520、管理 760（一级切换窄→二级管理宽）。
分区卡宽预览量得分类/漫画同为 168、间距 18（同 `ios-row-card`
与 HorizontalShelf），可见张数差为数据张数。chips 与分区同源
同序：漫画 channels 数组同时驱动 CollectionLinks 与分区列表，
顺序一致（分类页 chips 为目录入口、分区为频道列表，漫画无
目录入口故一一对应）。hero 同一 CategoryHeroCarousel，预览
量得徽标/标题/副信息/圆点/封面位置尺寸与分类页一致。
搜索页：分段未选中文字内联 `--p-on` 保证对比度；漫画分段
占位「搜索漫画…」、右上漫画源胶囊（切换窄→管理宽）、视频
专属区块（热搜榜/热门题材/作者）隐藏，提交后全部漫画源
跨源搜索按源分组。我的页：收藏/历史漫画 pill 常显（无收藏
也可见入口），全部漫画源收藏/历史合并显示带源名。视频侧
文件零改动（Search/Profile 为共享页，只动漫画分段逻辑）。

## 3.10.13 对照修正

设置页漫画源分组行常显：「全部」分组下拉 +「管理分组」不再
以有用户分组为条件（此前无分组时整行隐藏，与视频源并排缺一行）。
工具行随之照视频侧有分组时的组织：只剩「一键检测」独占，
「管理分组」只在下拉旁一处。预览截图量像素核对设置页视频/
漫画两栏分组行位置尺寸一致。视频侧文件零改动。
我的页接入全部源：收藏类型 pills 常显（无收藏也可见漫画入口，
照历史 pills）；右上源胶囊随当前类型切换（照搜索页分段逻辑与
`ios-source-pill` 组件），漫画收藏/历史时显示当前漫画源，点开
切换窄弹窗→管理宽弹窗，视频类型时维持视频源胶囊。
漫画收藏卡副标题不再重复源名（收藏无作者/状态字段，只留源名
标签，照视频收藏卡无真实副信息时不凑字）。
详情页 iPad 横屏适配：≥900px 内容栏放宽至 1280、左右边距 32、
章节网格 6 列（竖屏维持 960 栏与 2/3 列）。分区预览加载改
3 路并发（此前单串行队列，分类多时排队久）。
阅读设置整套：阅读页右上设置入口，Sheet 内图片宽度（适宽/
原图）、亮度、页间距、自动滚动+速度、点击翻页方向（左上一页/
右上一页），全部持久化在漫画偏好里，即时生效。
缓存清理：漫画源管理底部清理缓存行（照视频侧设置行，漫画图片
与视频共用同一媒体缓存，显示占用、确认后清理）。追更提醒：
进漫画页检查收藏最新章节（最多 20 部），有新章标题旁角标+
收藏卡副标题「有更新」，不另造通知系统。
分类页频道 chips 改一行横滑不换行（用户点名改视频侧例外，
与漫画频道行一致；其余分类页不动）。
分类页改名视频页（用户点名改视频侧例外）：底栏、页标题、
桌面侧栏与设置启动页选项「分类」→「视频」（新键 nav.video，
繁中「影片」、英文 Videos；nav.categories 保留分类本义供漫画
分类行 aria 与导入预览能力列表）。

## 3.10.14 我的页类型切换归位

我的页下方视频/漫画小标签与右上源胶囊重复，用户确认去掉：
下方收藏/历史分段与卡片照官方原样，只删小标签行。类型切换
靠右上胶囊弹窗顶部的视频/漫画分段（照搜索页分段样式，只显示
类型名不带计数，3.10.15 去掉数字；漫画类型下继续观看换继续阅读（漫画历史进度，照继续观看卡片样式），视频类型照官方，漫画历史分段改阅读历史、漫画卡不显示源标签；有帖子源时收藏多一个帖子段），选哪类显示哪类
源列表并切换我的页当前类型。两切换弹窗新增可选顶部槽位
headerExtra，不传时与原弹窗完全一致，其余页面零影响；桌面端
标题行补同一胶囊，避免去掉小标签后无入口。
漫画源管理分组行改动态显示（照视频源 `showFilterSelect`）：有用户分组
（或搜索中/已选筛选）才显示「全部」下拉+管理分组行；没分组时
无下拉行，管理分组进工具行与一键检测两半，搜索后直接源列表。
工具区补齐视频源对应项：站点 Cookie 复用视频侧
`SiteCookieManagerModal`（漫画源与视频源同注册表、同 cookie
机制，列表含漫画源）；清理未通过照视频侧，出现在一键检测有
失败结果后，点开进批量管理并预选失败源。
漫画源管理底部清理缓存行按用户要求删除（缓存清理走设置原有入口）。
