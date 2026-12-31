# 漫画

漫画与视频共用同一套源体系与页面版式，只是源包类型不同：底栏/侧栏「漫画」一格
（视频相关格之后、「我的」之前），不依赖激活的视频源。无视频源时引导页有
「先看漫画」入口；导入过漫画源后 `SourceGate` 直接放行进 App。

## 事实来源

- 前端：`src/features/manga/`（`Manga.tsx` 发现/书架/详情/阅读器/源切换/源管理，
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
  带图标的频道 chips 行（`CollectionLinks`/`CollectionLink`，内容为漫画分类）、
  分区横滑行（`ios-channel-heading` + 「全部 >」+ `HorizontalShelf`，
  卡片 `MediaCard`，封面角标放更新话数等已有字段，没有的不编造）。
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
  移动端行点击打开同一管理 sheet。管理页对照视频源管理：导入卡
  （订阅链接/源包/分享码）、成人显隐开关、源卡片（`src-card` 样式、
  标签/成人徽标、使用中标记）、移除二次确认（`ConfirmDialog`）。
- 漫画页不再有顶部源 chips 行与齿轮入口。搜索：视频分类页无页内搜索栏
  （底栏搜索球为视频搜索），漫画搜索收进标题行搜索按钮，点开
  `LocalSearchInput` 行，结果为同一媒体网格。发现/书架切换为标题行右侧
  源胶囊旁的分段控件（视频侧无直接对应物）。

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

- 偏好 `hghubx_manga_prefs_v1`（成人显隐、阅读模式、当前源、最近使用源），
  收藏 `hghubx_manga_favorites_v1`，进度 `hghubx_manga_progress_v1`
  （按 `pluginId|mangaId`，竖滑存滚动比例、翻页存页码），
  进过漫画标记 `hghubx_manga_entered_v1`。与视频收藏/历史平行、入口唯一
  （漫画格内书架），不混入账号收藏模型。

## 失败行为

导入失败、订阅无漫画源、源不存在、超时走 `error.manga*` / `error.sourceIsManga`
语义键（已登记 `backendKeys.ts`）；源抛出的错误去掉 `SRC_RUNTIME:` 等内部前缀后
原样展示源给出的原因。列表/详情/阅读页失败都有重试入口，不缓存失败结果。

## 验证

- 前端 `node scripts/typecheck.mjs`、`node scripts/check-i18n.mjs`、
  `node scripts/check-i18n-packs.mjs`、`node scripts/check-doc-links.mjs`。
- 三个改写源在 Node 模拟宿主（同步 `host.fetch` + `host.htmlQuery` 原始属性 +
  origins 白名单强制）下真实请求跑通 home→category→search→detail→pages
  与首图/封面；源包经 `validateSourcePackage` preflight 校验。
- Rust 编译与真机图片/手感/侧载安装待 CI 与真机验证（常驻回归待核实，
  新增测试须先经维护者同意）。
