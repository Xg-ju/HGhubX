# 漫画

漫画是独立于视频源的子系统：底栏/侧栏「漫画」一格（视频相关格之后、「我的」之前），
不依赖激活的视频源。无视频源时，引导页有「先看漫画」入口；导入过漫画源后
`SourceGate` 直接放行进 App。漫画源管理有两个入口、同一组件
（`MangaManageSheet`）：漫画页内齿轮，与设置「源」分组里紧跟「视频源」行之后的
「漫画源」行（行样式、标题命名与视频源对应，副标题显示已装个数）；
管理页呈现对齐视频源管理（`DialogHeader` 标题、导入卡、源卡片列表、
移除二次确认），功能仍是漫画的订阅导入与「显示成人源」开关。

## 事实来源

- 前端：`src/features/manga/`（`Manga.tsx` 发现/书架/详情/阅读器，
  `api.ts` 归一化，`storage.ts` 偏好/收藏/进度，`manga.css`）。
- Rust：`src-tauri/src/source/manga.rs`（导入、存储、合成包、垫片、调用）。
- 导航：`src/shared/model/store.tsx` 的 `Tab`/`Page`（`manga` 格、
  `mangaDetail`/`mangaReader` 栈页），`src/app/App.tsx` 接线。

## 插件兼容层

- 只接受用户导入的 iDuanJu 漫画插件：订阅 JSON（只取 `type: "comic"`，
  逐个下载插件包）或单个 `.idjplugin` 包。不内置任何源站地址。
- 插件包存 `<app_data_dir>/manga_sources/<id>.json`，不进视频源列表。
  成人标记以包内 manifest 的 `adult` 为准（订阅层可能没有该字段）；
  「显示成人源」开关在漫画源管理里，默认显示（用户自己的订阅）。
- 调用时把插件合成为 HGhubX `SourcePackage` 复用既有 QuickJS 沙箱：
  `network.origins` 来自插件 `permissions.http` 域名，`mediaOrigins`
  来自 `permissions.media` 并并入业务域；代码为垫片 prelude + 插件代码，
  `export default` 变换为 `module.exports`，插件以 `host` 形参拿到垫片对象。
- 垫片映射：`host.http.request` → `host.fetch`（响应 `text`/`body` 双填、
  任意 HTTP 状态都 resolve、跟随重定向由宿主处理）；
  `host.html.parse` → `host.htmlQuery` 节点包装（`select`/`selectFirst`/
  `text`/`attr`/`html`，`attr` 返回原始属性值不绝对化）；
  `host.error(code, message)` 返回带 `code` 的 Error；`host.log` 为空操作；
  `setTimeout`/`clearTimeout`/`console` 只做存在性垫片（预热类定时器不执行）。
- 方法白名单：`home`/`category`/`search`/`detail`/`pages`/`filterPanel`；
  入参永远传对象，`pages` 固定三字段全填 `{id, mangaId, chapterId}`。
  同一插件调用串行化（插件有模块级预算计时与镜像状态），单次超时 20 秒。
- 插件全局状态不跨调用保留（每次调用独立 QuickJS 上下文），镜像轮转与
  响应缓存每次从头开始；这是与原宿主的已知差异，只影响速度不影响结果。

## 图片

封面与阅读页图片走既有 `/img` 路由，`sid` 传漫画插件 id。
`source::source_media_policy` 查不到视频源策略时回退
`manga::media_policy`：默认 Referer 为首个业务域，附带范围为声明域
及其子域（插件图片常在未声明的子域上，硬拦会全灭）。
阅读器竖滑模式图片 `loading="lazy"` + `content-visibility` 限解码量，
单图失败可点按重试。封面用共享 `Img`（渲染 `absolute inset-0` 图片框），
卡片与详情封面父容器必须 `position: relative`，否则封面填满全屏
（2026-12-31 真机回归，见 `docs/lessons.md`）。阅读器是栈页，
App 底栏按既有机制（`stack.length === 0` 才显示）在阅读页自动隐藏。

## 前端状态

- 偏好 `hghubx_manga_prefs_v1`（成人显隐、阅读模式、当前源），
  收藏 `hghubx_manga_favorites_v1`，进度 `hghubx_manga_progress_v1`
  （按 `pluginId|mangaId`，竖滑存滚动比例、翻页存页码），
  进过漫画标记 `hghubx_manga_entered_v1`。与视频收藏/历史平行、入口唯一
  （漫画格内书架），不混入账号收藏模型。
- 分类行与源切换行永远一行横滑；网格列数按宽度分档
  （<600 三列、600–900 四列、≥900 五列、≥1500 七列）。

## 失败行为

导入失败、源不存在、超时走 `error.manga*` 语义键；插件抛出的错误
去掉 `SRC_RUNTIME:` 等内部前缀后原样展示插件给出的原因。
列表/详情/阅读页失败都有重试入口，不缓存失败结果。

## 验证

- 前端 `tsc --noEmit`、`node scripts/check-i18n.mjs`、
  `node scripts/check-i18n-packs.mjs`。
- 垫片用真实订阅的三个漫画插件在 Node 模拟宿主下跑通
  home→detail→pages 与 search（只读请求）。
- Rust 编译与真机图片/手感/侧载安装待 CI 与真机验证（常驻回归待核实，
  新增测试须先经维护者同意）。
