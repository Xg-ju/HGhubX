/* 小说：版式与源体系对照视频侧——发现页套分类页（标题行+源胶囊、Hero
   轮播、频道 chips、分区横滑），源切换/管理套视频源 sheet，源包与视频源
   同一格式（kind="novel"）。不内置任何源，源由用户导入。 */
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, cover, hasBrowsableSourceOrigin, isMobile } from "../../shared/api/api";
import type { VideoCard } from "../../shared/api/types";
import { useNavigationActions, useToast } from "../../shared/model/store";
import { openSiteAccess } from "../../shared/model/quickOverlays";
import { Button, Input, SegmentedControl, Surface, TextArea } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import { ConfirmDialog, DialogHeader, Empty, Img, Modal, PosterGridSkeleton, Sheet, ShelfSkeleton, Toggle } from "../../shared/ui/ui";
import { MediaCard } from "../../shared/ui/cards";
import { capturePosterTransition, PosterLongPressMenu, usePosterTransitionTarget, type PosterMenuState } from "../../shared/ui/posterFx";
import { NOVEL_COVER_STYLES, setNovelCoverStyle, setNovelSystemCover, useNovelCoverStyle, useNovelSystemCover, type NovelCoverStyle } from "../../shared/ui/defaultCover";
import { useFavSparkle } from "../../shared/ui/favSparkle";
import { CollectionLink, CollectionLinks } from "../../shared/ui/CollectionLink";
import { HorizontalShelf } from "../../shared/ui/HorizontalShelf";
import { LocalSearchInput } from "../../shared/ui/LocalSearchInput";
import { SourceIconBadge } from "../../shared/ui/SourceIconBadge";
import {
  IAward, IBack, IBook, ICheck, IChevR, IChevronDown, IChevronUp, IClipboard, IClock, IClose, IFileText, IFlame,
  IHistory, ILayers, ILink, IMore, IRefresh, ISearch, ISettings, ISpark, IStar, IStarF,
} from "../../shared/ui/icons";
import { SourceSelect } from "../../shared/ui/SourceSelect";
import { SubscriptionUpdateButtonLabel, SubscriptionUpdateProgressBar, type SubscriptionProgress } from "../../shared/ui/SubscriptionUpdateProgress";
import SourceCheckbox from "../settings/SourceCheckbox";
import { formatI18nList, tr } from "../../shared/i18n";
import { notifyLibrarySourceChanged, onLibrarySourceChanged } from "../../shared/lib/sourceEvents";
import { CategoryHeroCarousel } from "../category/CategoryHeroCarousel";
import type { CategoryHeroSlide } from "../category/categoryOverview";
import {
  importNovelSources, listNovelSources, novelCategory, novelDetail, novelErrorText,
  novelHome, novelPages, novelSearch, peekNovelCategory, peekNovelDetail, peekNovelHome,
  removeNovelSource,
  type NovelCategory, type NovelChapter, type NovelDetail, type NovelItem,
  type NovelSection, type NovelSourceInfo,
} from "./api";
import {
  isNovelFavorite, markEnteredNovel, readNovelFavorites, readNovelHistory,
  readNovelPrefs, readNovelProgressMap, readNovelUpdates, writeNovelUpdates, novelProgressKey, saveNovelProgress,
  reconcileNovelPrefs, writeNovelFavorites, writeNovelPrefs,
  type NovelFavorite, type NovelPrefs, type NovelProgress,
} from "./storage";
import {
  fileToCoverDataUrl, getNovelCustom, novelBookKey, novelChapterDisplayTitle,
  novelDisplayTitle, setNovelCustomChapterTitle, setNovelCustomCover,
  setNovelCustomTags, setNovelCustomTitle, useNovelCustomMap,
} from "./custom";
const SiteCookieManagerModal = lazy(() => import("../settings/SiteCookieManagerModal"));
import "./novel.css";
import "../settings/source-manager.css";

/* 频道图标语义对位（照视频侧 resolveCatalogIcon 的映射习惯）：
   最新/更新=时钟、热门/人气=火焰、榜=奖杯、全部/综合=层叠，其余按序轮换。 */
const CHANNEL_FALLBACK_ICONS = [ISpark, IAward, IStar, ILayers];

/* 小说源检测结果持久化（照视频源 readSourceChecks）：切换列表状态点
   绿=通过、红=未通过、灰=未检测。 */
const NOVEL_CHECKS_KEY = "hghubx_novel_source_checks_v1";
type NovelCheckRecord = { version: string; result: "passed" | "failed"; checkedAt: number; ms?: number; count?: number };
function readNovelChecks(): Record<string, NovelCheckRecord> {
  try {
    const raw = JSON.parse(localStorage.getItem(NOVEL_CHECKS_KEY) ?? "{}") as Record<string, NovelCheckRecord>;
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}
function writeNovelCheck(source: NovelSourceInfo, result: "passed" | "failed", ms?: number, count?: number) {
  try {
    const all = readNovelChecks();
    all[source.id] = { version: source.version, result, checkedAt: Date.now(), ms, count };
    localStorage.setItem(NOVEL_CHECKS_KEY, JSON.stringify(all));
  } catch { /* 存储满时保留内存态 */ }
}

/* 新导入/未检测过的小说源自动检测（切换弹窗与管理页共用）：
   无有效记录（版本已变也算）才探，并发 2，结果持久化出状态点；
   在途去重，记录写不进存储时本会话不反复重探同一源。 */
const novelCheckInFlight = new Map<string, Promise<boolean>>();
const novelAutoAttempted = new Set<string>();
function autoCheckNovelSources(sources: NovelSourceInfo[], onDone?: () => void) {
  const records = readNovelChecks();
  const pending = sources.filter((src) =>
    records[src.id]?.version !== src.version
    && !novelAutoAttempted.has(`${src.id}@${src.version}`));
  if (pending.length === 0) return;
  for (const src of pending) novelAutoAttempted.add(`${src.id}@${src.version}`);
  let index = 0;
  const worker = async () => {
    while (index < pending.length) {
      const source = pending[index++];
      const key = `${source.id}@${source.version}`;
      let probe = novelCheckInFlight.get(key);
      if (!probe) {
        probe = novelHome(source.id, { force: true })
          .then((home) => { const count = home.items.length + home.sections.reduce((n, sec) => n + sec.items.length, 0); if (count === 0) throw new Error("empty"); writeNovelCheck(source, "passed", undefined, count); return true; })
          .catch(() => { writeNovelCheck(source, "failed"); return false; })
          .finally(() => { novelCheckInFlight.delete(key); });
        novelCheckInFlight.set(key, probe);
      }
      await probe;
      onDone?.();
    }
  };
  void Promise.all([worker(), worker()]);
}

function channelIcon(title: string, index: number) {
  if (/榜|排行/.test(title)) return IAward;
  if (/热门|人气|热度/.test(title)) return IFlame;
  if (/最新|最近|更新|今日|近期/.test(title)) return IClock;
  if (/全部|综合/.test(title)) return ILayers;
  if (/完结|连载/.test(title)) return IBook;
  return CHANNEL_FALLBACK_ICONS[index % CHANNEL_FALLBACK_ICONS.length];
}

/* 发现页频道（对照视频分类页 channels）：每个频道对应中间一个标签 +
   下方一个同名分区。源有真实 sections 用 sections；否则分类即频道，
   分区预览懒加载（对照视频侧 IntersectionObserver + 预览队列）。 */
type NovelChannel = {
  key: string;
  title: string;
  categoryId: string | null;
  seedItems: NovelItem[] | null;
};
type ChannelPreview = { loading: boolean; error: string; items: NovelItem[] | null };

function usePrefs(): [NovelPrefs, (next: NovelPrefs) => void] {
  const [prefs, setPrefs] = useState<NovelPrefs>(() => readNovelPrefs());
  const update = useCallback((next: NovelPrefs) => {
    setPrefs(next);
    writeNovelPrefs(next);
  }, []);
  return [prefs, update];
}

function visibleSources(sources: NovelSourceInfo[], prefs: NovelPrefs): NovelSourceInfo[] {
  return sources;
}

/* ================= 小说根页（对照视频分类页） ================= */

export default function Novel({ active, wide }: { active: boolean; wide: boolean }) {
  const { push } = useNavigationActions();
  const toast = useToast();
  const [prefs, setPrefs] = usePrefs();
  const [sources, setSources] = useState<NovelSourceInfo[] | null>(null);
  const [sourcesErr, setSourcesErr] = useState("");
  const [categories, setCategories] = useState<NovelCategory[]>([]);
  const [sections, setSections] = useState<NovelSection[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [items, setItems] = useState<NovelItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState("");
  const [sectionView, setSectionView] = useState<{ title: string; items: NovelItem[] } | null>(null);
  const [previews, setPreviews] = useState<ReadonlyMap<string, ChannelPreview>>(new Map());
  const [switchOpen, setSwitchOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const customMap = useNovelCustomMap();
  const loadSeqRef = useRef(0);

  const shown = useMemo(
    () => (sources ? visibleSources(sources, prefs) : []),
    [sources, prefs],
  );
  const activeSource = shown.find((s) => s.id === prefs.activePluginId) ?? shown[0] ?? null;
  const activeId = activeSource?.id ?? "";
  const browsing = categoryId !== null || sectionView !== null;

  const refreshSources = useCallback(async () => {
    try {
      const list = await listNovelSources();
      setSources(list);
      const latest = readNovelPrefs();
      const fixed = reconcileNovelPrefs(latest, list.map((src) => src.id));
      /* 别处（搜索/我的/设置）切的源要生效：每次刷新都以存储为准，不只 reconcile 修正时 */
      setPrefs(fixed ?? latest);
      setSourcesErr("");
      if (list.length > 0) markEnteredNovel();
    } catch (e) {
      setSources([]);
      setSourcesErr(novelErrorText(e));
    }
  }, []);

  useEffect(() => {
    void refreshSources();
  }, [refreshSources]);

  useEffect(() => {
    if (active) void refreshSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const loadFirst = useCallback(async () => {
    if (!activeId) return;
    const seq = ++loadSeqRef.current;
    /* SWR：切源/切分类先同步出缓存（冷启动含落盘 home），后台再刷新；
       60 秒内新鲜时 novelHome/novelCategory 直接回缓存不打源站。 */
    const cached = categoryId !== null
      ? peekNovelCategory(activeId, categoryId)
      : peekNovelHome(activeId);
    if (cached) {
      setItems(cached.items);
      setPage(1);
      setHasMore(cached.hasMore);
      if (categoryId === null) {
        if (cached.categories.length > 0) setCategories(cached.categories);
        setSections(cached.sections);
      }
      setLoading(false);
    } else {
      setLoading(true);
    }
    setErr("");
    try {
      const result = categoryId !== null
        ? await novelCategory(activeId, categoryId, 1)
        : await novelHome(activeId);
      if (loadSeqRef.current !== seq) return;
      const loadedSource = shown.find((src) => src.id === activeId);
      if (loadedSource) writeNovelCheck(loadedSource, "passed");
      setItems(result.items);
      setPage(1);
      setHasMore(result.hasMore);
      if (categoryId === null) {
        if (result.categories.length > 0) setCategories(result.categories);
        setSections(result.sections);
      }
    } catch (e) {
      if (loadSeqRef.current !== seq) return;
      /* 后台刷新失败保留已显示的缓存，不整页报错。 */
      if (!cached) {
        setItems([]);
        setErr(novelErrorText(e));
      }
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  }, [activeId, categoryId]);

  useEffect(() => {
    setCategories([]);
    setSections([]);
    setCategoryId(null);
    setSectionView(null);
    setPreviews(new Map());
  }, [activeId]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst, reloadSeq]);

  const loadMore = useCallback(async () => {
    if (!activeId || loadingMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const result = await novelCategory(activeId, categoryId ?? categories[0]?.id ?? "", nextPage);
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...result.items.filter((item) => !seen.has(item.id))];
      });
      setPage(nextPage);
      setHasMore(result.hasMore && result.items.length > 0);
    } catch (e) {
      toast(novelErrorText(e), "info");
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  }, [activeId, categories, categoryId, loadingMore, page, toast]);

  const openItem = useCallback((pluginId: string, item: NovelItem, el?: HTMLElement) => {
    if (el) capturePosterTransition(el, `novel:${pluginId}:${item.id}`);
    const updates = readNovelUpdates();
    const updateKey = `${pluginId}|${item.id}`;
    if (updates[updateKey]?.hasUpdate) { updates[updateKey] = { ...updates[updateKey], hasUpdate: false }; writeNovelUpdates(updates); window.dispatchEvent(new CustomEvent("hg:novel-updates-changed")); }
    push({
      kind: "novelDetail",
      pluginId,
      novelId: item.id,
      title: item.title,
      cover: item.cover,
    });
  }, [push]);


  const [posterMenu, setPosterMenu] = useState<({ item: NovelItem; pluginId: string } & PosterMenuState) | null>(null);
  const openPosterMenu = useCallback((pluginId: string, item: NovelItem, el: HTMLElement) => {
    setPosterMenu({
      item,
      pluginId,
      title: novelDisplayTitle(pluginId, item.id, item.title),
      subtitle: item.author || item.category || undefined,
      sourceEl: el,
      favorited: isNovelFavorite(readNovelFavorites(), pluginId, item.id),
    });
  }, []);
  const toggleMenuFavorite = useCallback(() => {
    if (!posterMenu) return;
    const favs = readNovelFavorites();
    const id = posterMenu.item.id;
    const next = isNovelFavorite(favs, posterMenu.pluginId, id)
      ? favs.filter((f) => !(f.pluginId === posterMenu.pluginId && f.novelId === id))
      : [{ pluginId: posterMenu.pluginId, novelId: id, title: posterMenu.item.title, cover: posterMenu.item.cover, addedAt: Date.now() }, ...favs];
    writeNovelFavorites(next);
  }, [posterMenu]);

  const selectSource = useCallback((source: NovelSourceInfo) => {
    const latest = readNovelPrefs();
    setPrefs({
      ...latest,
      activePluginId: source.id,
      recentPluginIds: [source.id, ...latest.recentPluginIds.filter((id) => id !== source.id)].slice(0, 8),
    });
    toast(tr("settings.enabled", source.name), "ok");
  }, [setPrefs, toast]);

  /* 追更提醒：进小说页检查收藏最新章节，有新章标题旁角标提示。 */
  const [updateCount, setUpdateCount] = useState(0);
  useEffect(() => {
    if (!active) return;
    const recount = () => setUpdateCount(readNovelFavorites().filter((fav) => readNovelUpdates()[`${fav.pluginId}|${fav.novelId}`]?.hasUpdate).length);
    recount();
    window.addEventListener("hg:novel-updates-changed", recount);
    let alive = true;
    const favs = readNovelFavorites();
    /* 延后 3 秒：追更逐本拉详情与首屏 home 同源串行，立刻跑会堵住首屏。 */
    const timer = window.setTimeout(() => { void (async () => {
      const map = readNovelUpdates();
      let changed = false;
      for (const fav of favs.slice(0, 20)) {
        try {
          const detail = await novelDetail(fav.pluginId, fav.novelId, fav.title, fav.cover);
          const latest = detail.chapters[detail.chapters.length - 1];
          if (!latest) continue;
          const key = `${fav.pluginId}|${fav.novelId}`;
          const prev = map[key];
          if (!prev) { map[key] = { latestChapterId: latest.id, hasUpdate: false }; changed = true; }
          else if (prev.latestChapterId !== latest.id) { map[key] = { latestChapterId: latest.id, hasUpdate: true }; changed = true; }
        } catch { /* 单个源失败不挡其他 */ }
      }
      if (changed) writeNovelUpdates(map);
      if (alive) setUpdateCount(readNovelFavorites().filter((fav) => map[`${fav.pluginId}|${fav.novelId}`]?.hasUpdate).length);
    })(); }, 3000);
    return () => { alive = false; window.clearTimeout(timer); window.removeEventListener("hg:novel-updates-changed", recount); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const heroSlides = useMemo<CategoryHeroSlide[]>(() => {
    if (browsing) return [];
    return items.slice(0, 7).map((item, index) => {
      /* hero 左侧照视频版式：分类徽标 + 作者·连载状态，标题下最新章节/简介。 */
      const statusText = item.status === "completed"
        ? tr("novel.completed")
        : item.status === "ongoing"
          ? tr("novel.ongoing")
          : item.status?.trim() || "";
      const latest = item.remarks?.trim() || "";
      const metaParts = [item.author?.trim(), statusText].filter(Boolean);
      return {
      video: {
        id: index + 1,
        series_id: item.id,
        title: novelDisplayTitle(activeId, item.id, item.title),
        cover: item.cover,
        description: latest || item.desc?.trim() || "",
        tags: metaParts.length > 0 ? [] : item.tags,
        score: item.score || 0,
        episode_count: 0,
        total_episodes: 0,
        update_label: undefined,
        hot: 0,
        like_count: 0,
        collect_count: 0,
        comment_count: 0,
        is_finished: false,
        is_original: 0,
      } satisfies VideoCard,
      channelId: "",
      channelLabel: item.category || sections.find((section) => section.items.some((entry) => entry.id === item.id))?.title || "",
      channelVideos: [],
      author: item.author || "",
      forceDefaultCover: true,
      customCover: customMap[novelBookKey(activeId, item.id)]?.cover,
      metaLabel: metaParts.join(" · "),
      };
    });
  }, [activeId, browsing, categories, customMap, items, sections]);

  const openHeroSlide = useCallback((slide: CategoryHeroSlide) => {
    const item = items.find((entry) => entry.id === slide.video.series_id);
    if (item) openItem(activeId, item, document.querySelector<HTMLElement>(".category-hero-card.is-center") ?? undefined);
  }, [activeId, items, openItem]);

  const channels = useMemo<NovelChannel[]>(() => {
    if (sections.length > 0) {
      const categoryIds = new Set(categories.map((cat) => cat.id));
      return sections.map((section) => ({
        key: `section|${section.id}|${section.title}`,
        title: section.title,
        categoryId: section.id && categoryIds.has(section.id) ? section.id : null,
        seedItems: section.items,
      }));
    }
    if (categories.length > 0) {
      return categories.map((cat) => ({
        key: `category|${cat.group}|${cat.id}`,
        title: cat.name,
        categoryId: cat.id,
        seedItems: null,
      }));
    }
    if (items.length > 0) {
      return [{ key: "home", title: tr("novel.latest"), categoryId: null, seedItems: items }];
    }
    return [];
  }, [categories, items, sections]);

  /* 分区预览懒加载（对照视频分类页）：分区进入视口附近才拉分类第一页，
     串行队列不并发打源站；失败只落在该分区，可重试。 */
  const scrollRef = useRef<HTMLDivElement>(null);
  const previewQueueRef = useRef<string[]>([]);
  const previewRunningRef = useRef(0);
  const previewLoadedRef = useRef(new Set<string>());
  const channelsRef = useRef<NovelChannel[]>([]);
  channelsRef.current = channels;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const loadChannelPreview = useCallback(async (channel: NovelChannel) => {
    if (!channel.categoryId || !activeIdRef.current) return;
    const sourceId = activeIdRef.current;
    const cachedItems = peekNovelCategory(sourceId, channel.categoryId)?.items ?? null;
    setPreviews((prev) => new Map(prev).set(channel.key, {
      loading: cachedItems === null, error: "",
      items: prev.get(channel.key)?.items ?? cachedItems,
    }));
    try {
      const result = await novelCategory(sourceId, channel.categoryId, 1);
      if (activeIdRef.current !== sourceId) return;
      setPreviews((prev) => new Map(prev).set(channel.key, { loading: false, error: "", items: result.items }));
    } catch (e) {
      if (activeIdRef.current !== sourceId) return;
      previewLoadedRef.current.delete(channel.key);
      setPreviews((prev) => new Map(prev).set(channel.key, {
        loading: false,
        error: cachedItems === null ? novelErrorText(e) : "",
        items: cachedItems,
      }));
    }
  }, []);

  /* 分区预览单路：Rust 侧同源调用串行锁，前端并发只会把请求提前塞进
     锁队列，点分类/详情反而排在几个预览后面。单路时前台请求最多等
     一个在途预览。浏览分类/详情覆盖/tab 非激活时暂停队列。 */
  const previewPausedRef = useRef(false);
  previewPausedRef.current = browsing || !active;
  const drainPreviewQueue = useCallback(() => {
    if (previewPausedRef.current) return;
    while (previewRunningRef.current < 1) {
      const nextKey = previewQueueRef.current.shift();
      if (!nextKey) return;
      const channel = channelsRef.current.find((ch) => ch.key === nextKey);
      if (!channel) continue;
      previewRunningRef.current += 1;
      void loadChannelPreview(channel).finally(() => {
        previewRunningRef.current -= 1;
        drainPreviewQueue();
      });
    }
  }, [loadChannelPreview]);

  const queueChannelPreview = useCallback((channel: NovelChannel) => {
    if (channel.seedItems || !channel.categoryId) return;
    if (previewLoadedRef.current.has(channel.key)) return;
    previewLoadedRef.current.add(channel.key);
    previewQueueRef.current.push(channel.key);
    drainPreviewQueue();
  }, [drainPreviewQueue]);

  useEffect(() => {
    previewLoadedRef.current.clear();
    previewQueueRef.current = [];
  }, [activeId]);

  /* 源在任何入口被更新/导入/移除后广播到这里：重拉 home 并清分区预览，
     不再停在更新前的旧分类/旧条目（tab 保活，state 不会自己刷新）。 */
  useEffect(() => onLibrarySourceChanged("novel", () => {
    previewLoadedRef.current.clear();
    previewQueueRef.current = [];
    setPreviews(new Map());
    setCategories([]);
    setSections([]);
    setCategoryId(null);
    setSectionView(null);
    void refreshSources();
    setReloadSeq((n) => n + 1);
  }), [refreshSources]);

  useEffect(() => {
    if (browsing || channels.length === 0) return;
    /* 首屏分区不等观察器：串行队列先拉前几个，避免骨架久等像加载不出来。 */
    channels.slice(0, 2).forEach(queueChannelPreview);
    const rootEl = scrollRef.current;
    if (typeof IntersectionObserver === "undefined" || !rootEl) {
      channels.forEach(queueChannelPreview);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const key = entry.target.getAttribute("data-novel-channel");
          const channel = channelsRef.current.find((ch) => ch.key === key);
          if (channel) queueChannelPreview(channel);
        }
      },
      { root: rootEl, rootMargin: "420px 0px", threshold: 0 },
    );
    rootEl.querySelectorAll("[data-novel-channel]").forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [browsing, channels, queueChannelPreview]);

  useEffect(() => {
    if (!browsing && active) drainPreviewQueue();
  }, [active, browsing, drainPreviewQueue]);

  /* 相邻分类预加载（克制：只预拉当前分类的下一个，且无缓存才拉；
     闲置 1.2 秒后发，不抢当前页请求）。 */
  useEffect(() => {
    if (!active || !activeId || categoryId === null || loading || categories.length < 2) return;
    const idx = categories.findIndex((cat) => cat.id === categoryId);
    const next = idx >= 0 ? categories[idx + 1] : undefined;
    if (!next || peekNovelCategory(activeId, next.id)) return;
    const timer = window.setTimeout(() => {
      void novelCategory(activeId, next.id, 1).catch(() => { /* 预加载失败静默 */ });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [active, activeId, categories, categoryId, loading]);

  const openChannel = useCallback((channel: NovelChannel) => {
    if (channel.categoryId) {
      setSectionView(null);
      setCategoryId(channel.categoryId);
    } else {
      setSectionView({ title: channel.title, items: channel.seedItems ?? [] });
    }
  }, []);

  return (
    <div className="ios-page novel-root absolute inset-0 bg-bg flex flex-col">
      <div className={`ios-page-heading ios-category-header shrink-0 ${scrolled ? "is-scrolled" : ""}`}>
        <div className="ios-category-heading-row">
          <div className="ios-category-heading-title">
            <h1 className="ios-page-title text-on shrink-0">{tr("nav.novel")}</h1>
            {categories.length > 0 && (
              <span className="text-[12.5px] font-medium text-mut whitespace-nowrap">
                {tr("novel.categoriesCount", categories.length)}
              </span>
            )}
            {updateCount > 0 && (
              <span className="novel-update-badge">{tr("novel.updatesCount", updateCount)}</span>
            )}
          </div>
          <div className="novel-heading-actions">
            {activeSource && (
              <Button
                type="button"
                data-active-source-pill="header"
                aria-label={tr("novel.switchSourceCurrent", activeSource.name)}
                title={activeSource.name}
                onClick={() => setSwitchOpen(true)}
                className="ios-source-pill pressable"
              >
                <SourceIconBadge
                  source={{ id: activeSource.id, origins: activeSource.origins }}
                  displayName={activeSource.name}
                  size="xs"
                  fallbackIcon={<ILayers size={14} strokeWidth={1.9} className="shrink-0 text-mut" />}
                />
                <span className="truncate">{activeSource.name}</span>
                <IChevronDown size={13} className="shrink-0 text-mut" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div
        ref={scrollRef}
        className={`ios-category-shelves flex-1 scroll-y ${isMobile ? "pb-24" : "pb-8"} pt-1`}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
      >
        {sources === null ? (
          <div className="novel-center"><Loader label={tr("common.loading")} /></div>
        ) : sources.length === 0 ? (
          <Empty
            icon={<IBook size={26} />}
            title={tr("novel.noSources")}
            sub={sourcesErr || tr("novel.noSourcesHint")}
            action={tr("novel.importSources")}
            onAction={() => setManageOpen(true)}
          />
        ) : loading && !browsing ? (
          <div aria-busy="true">
            <ShelfSkeleton count={wide ? 7 : 4} />
            <ShelfSkeleton count={wide ? 7 : 4} />
          </div>
        ) : err ? (
          <Empty
            icon={<IRefresh size={26} />}
            title={tr("novel.loadFailed")}
            sub={err}
            action={tr("common.retry")}
            onAction={() => setReloadSeq((n) => n + 1)}
          />
        ) : browsing ? (
          <>
            <div className="ios-channel-heading">
              <Button
                onClick={() => { setCategoryId(null); setSectionView(null); }}
                aria-label={tr("common.back")}
                className="ios-nav-btn shrink-0"
              >
                <IBack size={20} />
              </Button>
              <span className="flex-1 min-w-0">
                <span role="heading" aria-level={2} className="ios-channel-heading-title">
                  {sectionView?.title ?? categories.find((cat) => cat.id === categoryId)?.name ?? ""}
                </span>
              </span>
            </div>
            {categories.length > 0 && (
              <div className="novel-category-row" role="group" aria-label={tr("nav.categories")}>
                {categories.map((cat) => (
                  <Button
                    key={`${cat.group}|${cat.id}`}
                    aria-pressed={categoryId === cat.id}
                    onClick={() => { setSectionView(null); setCategoryId(cat.id); }}
                    className="ios-filter-pill shrink-0 whitespace-nowrap"
                  >
                    {cat.name}
                  </Button>
                ))}
              </div>
            )}
            {loading ? (
              <PosterGridSkeleton count={wide ? 10 : 6} wide={wide} />
            ) : (sectionView ? sectionView.items : items).length === 0 ? (
              <Empty icon={<ISearch size={26} />} title={tr("novel.emptyResult")} />
            ) : (
              <>
                <div className={`ios-media-grid ${wide ? "is-wide" : ""}`}>
                  {(sectionView ? sectionView.items : items).map((item, itemIndex, list) => (
                    <NovelCard
                      key={item.id}
                      item={item}
                      
                      pluginId={activeId}
                      onOpenItem={openItem}
                      onLongPressItem={openPosterMenu}
                    />
                  ))}
                </div>
                {!sectionView && hasMore && (
                  <div className="novel-load-more">
                    <Button className="novel-secondary-btn" disabled={loadingMore} onClick={() => void loadMore()}>
                      {loadingMore ? tr("common.loading") : tr("novel.loadMore")}
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        ) : items.length === 0 && sections.length === 0 ? (
          <Empty icon={<ISearch size={26} />} title={tr("novel.emptyResult")} />
        ) : (
          <>
            {heroSlides.length >= 3 && (
              <CategoryHeroCarousel
                slides={heroSlides}
                coverSourceId={activeId}
                coverVote={false}
                showChannelLabel
                onOpenSlide={openHeroSlide}
              />
            )}
            {channels.length > 0 && (
              <CollectionLinks className="ios-category-links novel-channel-links mb-6" data-count={channels.length}>
                {channels.map((channel, idx) => {
                  const EntryIcon = channelIcon(channel.title, idx);
                  return (
                    <CollectionLink
                      key={channel.key}
                      icon={<EntryIcon size={16} strokeWidth={1.8} />}
                      title={channel.title}
                      onClick={() => openChannel(channel)}
                    />
                  );
                })}
              </CollectionLinks>
            )}
            {channels.map((channel, channelIndex) => {
              const preview = previews.get(channel.key);
              const shelfItems = channel.seedItems ?? preview?.items ?? null;
              return (
                <section
                  key={channel.key}
                  data-novel-channel={channel.key}
                  aria-label={channel.title}
                  className="mb-6 a-rise"
                  style={{ animationDelay: `${Math.min(channelIndex * 50, 300)}ms` }}
                >
                  <div className="ios-channel-heading">
                    <span className="flex-1 min-w-0">
                      <span role="heading" aria-level={2} className="ios-channel-heading-title">
                        {channel.title}
                      </span>
                    </span>
                    <Button
                      onClick={() => openChannel(channel)}
                      aria-label={`${tr("common.all")} · ${channel.title}`}
                      className="ios-channel-heading-more pressable"
                    >
                      <span className="truncate">{tr("common.all")}</span>
                      <IChevR size={14} className="shrink-0" />
                    </Button>
                  </div>
                  {shelfItems === null ? (
                    preview?.error ? (
                      <div className="novel-channel-error" role="status">
                        <span>{preview.error}</span>
                        <Button
                          className="text-primary font-semibold px-2 min-h-9"
                          onClick={() => {
                            previewLoadedRef.current.delete(channel.key);
                            queueChannelPreview(channel);
                          }}
                        >
                          {tr("common.retry")}
                        </Button>
                      </div>
                    ) : (
                      <ShelfSkeleton />
                    )
                  ) : shelfItems.length === 0 ? (
                    <div className="novel-channel-error" role="status">{tr("novel.emptyResult")}</div>
                  ) : (
                    <HorizontalShelf
                      label={tr("category.contentPreview", channel.title)}
                      active={active}
                      itemCount={shelfItems.length}
                    >
                      {shelfItems.map((item, itemIndex) => (
                        <div key={item.id} className="ios-row-card">
                          <NovelCard
                            item={item}
                            
                            pluginId={activeId}
                            onOpenItem={openItem}
                            onLongPressItem={openPosterMenu}
                          />
                        </div>
                      ))}
                    </HorizontalShelf>
                  )}
                </section>
              );
            })}
            {channels.length > 0 && (
              <p className="novel-end-note" role="status">{tr("category.allChannelsShown")}</p>
            )}
          </>
        )}
      </div>

      <PosterLongPressMenu
        state={posterMenu}
        onClose={() => setPosterMenu(null)}
        onToggleFavorite={toggleMenuFavorite}
        onOpenDetail={(el) => { const item = posterMenu?.item; setPosterMenu(null); if (item) openItem(posterMenu?.pluginId ?? activeId, item, el); }}
      />
      <NovelSourceSwitcher
        open={switchOpen}
        onClose={() => setSwitchOpen(false)}
        sources={shown}
        activeId={activeId}
        recentIds={prefs.recentPluginIds}
        userGroups={prefs.groups}
        onSelect={(source) => {
          selectSource(source);
          setSwitchOpen(false);
        }}
        onManage={() => {
          setSwitchOpen(false);
          setManageOpen(true);
        }}
      />
      <NovelManageSheet
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        sources={sources ?? []}
        prefs={prefs}
        onPrefs={setPrefs}
        onChanged={() => {
          void refreshSources();
        }}
      />
    </div>
  );
}

const NovelCard = memo(function NovelCard({
  item, pluginId, onOpenItem, onLongPressItem, coverVariant,
}: {
  item: NovelItem;
  pluginId: string;
  onOpenItem: (pluginId: string, item: NovelItem, el?: HTMLElement) => void;
  onLongPressItem: (pluginId: string, item: NovelItem, el: HTMLElement) => void;
  coverVariant?: number;
}) {
  useNovelCustomMap();
  const displayTitle = novelDisplayTitle(pluginId, item.id, item.title);
  const customCover = getNovelCustom(pluginId, item.id)?.cover;
  /* 稳定引用保住 MediaCard 的 memo：内联对象/闭包会让整列卡片陪跑重渲染 */
  const fallbackCover = useMemo(
    () => ({ title: displayTitle, author: item.author || undefined, force: true, variant: coverVariant, customSrc: customCover }),
    [displayTitle, item.author, coverVariant, customCover],
  );
  const onOpenElement = useCallback((el: HTMLElement) => onOpenItem(pluginId, item, el), [onOpenItem, pluginId, item]);
  const onLongPressElement = useCallback((el: HTMLElement) => onLongPressItem(pluginId, item, el), [onLongPressItem, pluginId, item]);
  return (
    <MediaCard
      title={displayTitle}
      cover={item.cover}
      coverSourceId={pluginId}
      coverRole="post"
      coverVote={false}
      fallbackCover={fallbackCover}
      score={item.score}
      subtitle={item.author || undefined}
      onOpenElement={onOpenElement}
      onLongPressElement={onLongPressElement}
    />
  );
});

/* ================= 切换小说源（对照切换视频源 sheet） ================= */

function IShield({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z" />
      <path d="m9.5 12.2 1.8 1.8 3.5-3.8" />
    </svg>
  );
}

export function NovelSourceSwitcher({
  open, onClose, sources, activeId, recentIds, userGroups = [], onSelect, onManage, headerExtra,
}: {
  open: boolean;
  onClose: () => void;
  sources: NovelSourceInfo[];
  activeId: string;
  recentIds: string[];
  userGroups?: { id: string; name: string; sourceIds: string[] }[];
  onSelect: (source: NovelSourceInfo) => void;
  onManage: () => void;
  /* 可选顶部槽位（我的页视频/小说分段）；不传时与原弹窗完全一致。 */
  headerExtra?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  useEffect(() => {
    if (!open) {
      setQuery("");
      setGroupFilter("all");
      return;
    }
    // 照视频源：打开默认选中当前启用源的首个分组，没有则「全部」。
    const activeGroup = userGroups.find((g) => g.sourceIds.includes(activeId));
    setGroupFilter(activeGroup?.id ?? "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const groups = userGroups;
  /* 状态点修复：无检测记录（或版本已变）的源打开弹窗时自动检测，
     否则从未手动测试/未启用过的源（如 TIBIU）永远没有状态点。
     并发 2，照管理页 runCheck 用 novelHome 探活，结果持久化。 */
  const [, setChecksTick] = useState(0);
  const sourcesKey = sources.map((src) => `${src.id}@${src.version}`).join("|");
  useEffect(() => {
    if (!open) return;
    /* 源列表异步到达/新导入后 sourcesKey 变化也要补探，此前只依赖
       open，列表晚到或导入新源时状态点永远不显示。探活不随关弹窗
       取消，跑完写记录，下次打开即有状态点。 */
    autoCheckNovelSources(sources, () => setChecksTick((n) => n + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourcesKey]);
  const novelChecks = readNovelChecks();
  const showDiscovery = sources.length > 6 || groups.length > 0;
  const filtered = sources.filter((source) => {
    if (groupFilter !== "all") {
      const group = groups.find((g) => g.id === groupFilter);
      if (!group?.sourceIds.includes(source.id)) return false;
    }
    const q = query.trim().toLowerCase();
    return !q || source.name.toLowerCase().includes(q);
  });
  const recent = (sources.length <= 3 || query.trim() ? [] : recentIds)
    .map((id) => sources.find((source) => source.id === id))
    .filter((source): source is NovelSourceInfo => source !== undefined && source.id !== activeId)
    .slice(0, 4);

  const content = (
    <div data-sheet-body="" className={`flex flex-col min-h-0 ${isMobile ? "max-h-full" : "max-h-[82dvh]"}`}>
      <DialogHeader title={tr("novel.switchSource")} onClose={onClose} />
      {headerExtra}
      {sources.length === 0 ? (
        <div className="px-4 pt-3 pb-1">
          <Surface className="rounded-(--r-md) bg-s2 p-4 text-center space-y-2">
            <div className="text-[13px] text-mut">{tr("novel.noSources")}</div>
          </Surface>
        </div>
      ) : (
        <>
          {(recent.length > 0 || showDiscovery) && (
            <div className="shrink-0 px-4 pt-3 pb-1.5 space-y-2.5">
              {recent.length > 0 && !query.trim() && (
                <div role="group" aria-label={tr("source.recentSources")} className="space-y-1.5">
                  <div className="text-[11px] font-medium text-mut">{tr("source.recentSources")}</div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {recent.map((source) => (
                      <Button
                        key={source.id}
                        type="button"
                        onClick={() => onSelect(source)}
                        className={
                          isMobile
                            ? "ios-filter-pill is-toolbar-action min-h-10 shrink-0 whitespace-nowrap max-w-[160px] truncate"
                            : "ios-filter-pill !min-h-8 !px-3 !py-1 !text-[12px] shrink-0 whitespace-nowrap max-w-[160px] truncate"
                        }
                      >
                        {source.name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {showDiscovery && (
                <>
                  <LocalSearchInput
                    value={query}
                    onChange={setQuery}
                    placeholder={tr("novel.searchSourcesPending")}
                    ariaLabel={tr("novel.searchSources")}
                    clearLabel={tr("common.clearSearch")}
                  />
                  {groups.length > 0 && (
                    <div
                      role="group"
                      aria-label={tr("settings.filterByGroup")}
                      className={isMobile ? "flex items-center gap-2 overflow-x-auto pb-0.5" : "flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto"}
                    >
                      {["all", ...groups.map((g) => g.id)].map((group) => (
                        <Button
                          key={group}
                          type="button"
                          aria-pressed={groupFilter === group}
                          onClick={() => setGroupFilter(group)}
                          className={
                            isMobile
                              ? "ios-filter-pill is-toolbar-action min-h-11 shrink-0 whitespace-nowrap"
                              : "ios-filter-pill !min-h-8 !px-3 !py-1 !text-[12px] shrink-0 whitespace-nowrap"
                          }
                        >
                          {group === "all" ? tr("common.all") : groups.find((g) => g.id === group)?.name ?? group}
                        </Button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {filtered.length === 0 ? (
            <div className="px-4 pt-3 pb-2">
              <Surface className="rounded-(--r-md) bg-s2 p-4 text-center text-[13px] text-mut">
                {tr("novel.noMatchingSources")}
              </Surface>
            </div>
          ) : (
            <div
              role="radiogroup"
              aria-label={tr("novel.switchSource")}
              className="flex-1 min-h-0 scroll-y overflow-y-auto px-4 pt-1.5 pb-2 space-y-1.5"
            >
              {filtered.map((source) => {
                const isActive = source.id === activeId;
                const labels = groups.filter((g) => g.sourceIds.includes(source.id)).map((g) => g.name);
                /* 当前源右侧盾牌快捷入口，照 SourceQuickSwitcher showSiteAccessShortcut。 */
                const showSiteAccessShortcut = isActive && hasBrowsableSourceOrigin(source.origins);
                const rowButton = (
                  <Button
                    key={showSiteAccessShortcut ? undefined : source.id}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    onClick={() => (isActive ? onClose() : onSelect(source))}
                    className={`source-switch-row ${showSiteAccessShortcut ? "flex-1 min-w-0" : "w-full"} min-h-12 px-3 py-2.5 rounded-(--r-md) text-left flex items-center justify-between gap-2.5 transition-colors pressable ${
                      isActive ? "is-active bg-pc text-on-pc inset-ring inset-ring-accent" : "bg-s2 text-on"
                    }`}
                  >
                    <SourceIconBadge
                      source={{ id: source.id, origins: source.origins }}
                      displayName={source.name}
                      active={isActive}
                      size="md"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {(() => {
                          // 照视频源：只有检测过才显示状态点（绿=通过/红=未通过），未检测不显示灰点。
                          const check = novelChecks[source.id];
                          const result = check?.version === source.version ? check.result : null;
                          if (!result) return null;
                          const label = result === "passed" ? tr("settings.checkPassed") : tr("settings.checkDidNotPass");
                          return (<>
                            <span data-source-health={result} title={label} aria-hidden="true"
                              className={`shrink-0 inline-block w-2 h-2 rounded-full ${result === "passed" ? "bg-mint" : "bg-danger"}`} />
                            <span className="sr-only">{label}</span>
                          </>);
                        })()}
                        <span className="text-[14px] font-semibold truncate">{source.name}</span>
                        <span className={`shrink-0 text-[11px] font-mono ${isActive ? "text-on-pc" : "text-dim"}`}>
                          v{source.version}
                        </span>
                      </div>
                      {labels.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 text-[12px] text-mut">
                          {labels.map((label) => (
                            <span key={label} className="px-1.5 py-px rounded-md bg-s3 text-[11px]">
                              {label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    {isActive && (
                      <span className="shrink-0 inline-flex items-center gap-1 text-[12px] font-medium">
                        <ICheck size={15} aria-hidden="true" />
                        <span>{tr("common.active")}</span>
                      </span>
                    )}
                  </Button>
                );
                if (!showSiteAccessShortcut) return rowButton;
                return (
                  <div key={source.id} className="flex items-stretch gap-1.5">
                    {rowButton}
                    <Button
                      type="button"
                      variant="secondary"
                      aria-label={tr("source.siteAccess")}
                      title={tr("source.siteAccess")}
                      onClick={() => { onClose(); openSiteAccess(source.id); }}
                      className="shrink-0 min-h-12 px-3 rounded-(--r-md) bg-s2 text-mut hover:text-on inline-flex items-center justify-center gap-1.5 text-[12px] font-medium pressable"
                    >
                      <IShield size={15} />
                      {!isMobile && <span>{tr("source.cookieManagerButton")}</span>}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      <div className="shrink-0 px-4 pt-2 pb-4">
        <Button
          type="button"
          variant="secondary"
          onClick={onManage}
          className="w-full min-h-11 text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
        >
          <ILink size={15} aria-hidden="true" />
          <span>{tr("novel.manageSources")}</span>
        </Button>
      </div>
    </div>
  );

  return isMobile ? (
    <Sheet open={open} onClose={onClose} label={tr("novel.switchSource")} avoidNativeKeyboard>{content}</Sheet>
  ) : (
    <Modal open={open} onClose={onClose} label={tr("novel.switchSource")} width={520}>{content}</Modal>
  );
}

/* ================= 管理小说源（对照管理视频源） ================= */

/* 管理小说源：结构逐项对照管理视频源（SourceManager）——已安装计数+
   导入/批量管理、工具行（一键检测/管理分组；站点 Cookie 是视频源账号
   体系，小说侧无等价物，不放假按钮）、搜索已安装、分组下拉、源行
   启用/停用/测试/…菜单、导入卡只在展开或无源时出现且默认空不预填。
   小说源不内置：包内无源包/订阅地址，只能用户自己粘贴导入。 */
/* 导入分组选择：逐项照视频源 SourceGroupPicker（常显「分组 / 不指定」行、
   展开多选已有分组 + 可新建分组名），数据换小说 prefs.groups。 */
function NovelGroupPicker({ groups, value, onChange, disabled }: {
  groups: NovelPrefs["groups"];
  value: { ids: readonly string[]; name: string };
  onChange: (next: { ids: readonly string[]; name: string }) => void;
  disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const selected = new Set(value.ids);
  const names = groups.filter((g) => selected.has(g.id)).map((g) => g.name);
  if (value.name.trim()) names.push(value.name.trim());
  const summary = formatI18nList(names);
  const Chevron = expanded ? IChevronUp : IChevronDown;
  return (
    <div className="min-w-0 w-full text-[13px] text-on">
      <Button type="button" className="flex min-h-11 w-full items-center gap-2 text-[13px]" disabled={disabled}
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span className="shrink-0 font-medium">{tr("settings.group")}</span>
        <span className="ml-auto min-w-0 truncate text-mut">{summary || tr("source.noGroupChange")}</span>
        <Chevron size={15} />
      </Button>
      {expanded && (
        <div className="grid min-w-0 grid-cols-1 gap-2 py-1">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 wrap-anywhere text-mut">{tr("source.importIntoGroupHint")}</span>
            <Button type="button" className="shrink-0 min-h-11 text-primary" disabled={disabled || (!value.ids.length && !value.name)}
              onClick={() => onChange({ ids: [], name: "" })}>{tr("common.clearShort")}</Button>
          </div>
          {groups.length > 0 && (
            <div className="scroll-y max-h-44 overflow-y-auto grid grid-cols-1 gap-1 sm:grid-cols-2" role="group" aria-label={tr("settings.group")}>
              {groups.map((g) => (
                <label key={g.id} className="flex min-h-11 min-w-0 items-center gap-2 cursor-pointer rounded-(--r-sm) bg-s3 px-3 py-1.5">
                  <SourceCheckbox checked={selected.has(g.id)} disabled={disabled} onChange={() => onChange({
                    ...value, ids: selected.has(g.id) ? value.ids.filter((id) => id !== g.id) : [...value.ids, g.id],
                  })} />
                  <span className="min-w-0 wrap-anywhere">{g.name}</span>
                </label>
              ))}
            </div>
          )}
          <Input className="w-full min-w-0 min-h-11 rounded-(--r-sm) bg-s3 px-3 text-[14px]" disabled={disabled}
            value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })}
            aria-label={tr("settings.newGroup")} placeholder={tr("source.newGroupOptional")} />
        </div>
      )}
    </div>
  );
}

const NOVEL_SOURCE_ACTION = isMobile ? "min-h-11 text-[13px] font-medium" : "min-h-[38px] text-[13px] font-medium";

/* 「统一系统封面」开关：只放小说源管理这一处。 */
const COVER_STYLE_LABELS: Record<NovelCoverStyle, () => string> = {
  classic: () => tr("novel.coverStyleClassic"),
  fresh: () => tr("novel.coverStyleFresh"),
  vintage: () => tr("novel.coverStyleVintage"),
  minimal: () => tr("novel.coverStyleMinimal"),
};

function SystemCoverRow() {
  const on = useNovelSystemCover();
  const style = useNovelCoverStyle();
  return (
    <Surface className="ios-surface rounded-(--r-md) bg-s2 p-3.5 grid gap-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-on">{tr("novel.systemCover")}</div>
          <div className="text-[12px] text-mut mt-0.5 leading-relaxed">{tr("novel.systemCoverHint")}</div>
        </div>
        <Toggle on={on} onChange={setNovelSystemCover} label={tr("novel.systemCover")} />
      </div>
      <div className="flex items-center gap-3">
        <div className="shrink-0 text-[13px] font-semibold text-on">{tr("novel.coverStyle")}</div>
        <SegmentedControl className="min-w-0 flex-1" aria-label={tr("novel.coverStyle")} activeIndex={NOVEL_COVER_STYLES.indexOf(style)}>
          {NOVEL_COVER_STYLES.map((value) => (
            <Button key={value} type="button" aria-pressed={style === value} onClick={() => setNovelCoverStyle(value)}>
              {COVER_STYLE_LABELS[value]()}
            </Button>
          ))}
        </SegmentedControl>
      </div>
    </Surface>
  );
}

function NovelManageSheet({
  open, onClose, sources, prefs, onPrefs, onChanged: onChangedProp, embedded = false,
}: {
  open: boolean;
  onClose: () => void;
  sources: NovelSourceInfo[];
  prefs: NovelPrefs;
  onPrefs: (next: NovelPrefs) => void;
  onChanged: () => void;
  embedded?: boolean;
}) {
  const toast = useToast();
  /* 所有入口共用本组件：源变更在此统一广播，对应 tab 重拉 home，
     不靠各入口自己记得通知（此前我的/搜索/设置入口更新后首页停旧数据）。 */
  const onChanged = useCallback(() => {
    onChangedProp();
    notifyLibrarySourceChanged("novel");
  }, [onChangedProp]);
  const [draft, setDraft] = useState("");
  const [importExpanded, setImportExpanded] = useState(false);
  const [importing, setImporting] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<SubscriptionProgress | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<NovelSourceInfo | null>(null);
  const [importErr, setImportErr] = useState("");
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [managing, setManaging] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [menuSourceId, setMenuSourceId] = useState<string | null>(null);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [importGroups, setImportGroups] = useState<{ ids: readonly string[]; name: string } | null>(null);
  const [checks, setChecks] = useState<Record<string, { state: "running" | "passed" | "failed"; version?: string; ms?: number; count?: number; error?: string }>>({});
  const [checkingAll, setCheckingAll] = useState(false);
  const [cookieManagerOpen, setCookieManagerOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const showImportCard = sources.length === 0 || importExpanded || Boolean(draft.trim()) || Boolean(importErr) || importing;
  // 照视频源 importSelection：在某分组筛选下导入默认进该分组，可改选/新建。
  const importSelection = importGroups ?? (groupFilter !== "all" && prefs.groups.some((g) => g.id === groupFilter)
    ? { ids: [groupFilter], name: "" }
    : { ids: [] as readonly string[], name: "" });
  const applyImportGroups = useCallback((base: NovelPrefs, importedIds: string[]): NovelPrefs => {
    if (!importedIds.length || (!importSelection.ids.length && !importSelection.name.trim())) return base;
    let groups = base.groups;
    const ids = [...importSelection.ids];
    const name = importSelection.name.trim().replace(/\s+/g, " ");
    if (name) {
      const existing = groups.find((g) => g.name.normalize("NFKC").toLowerCase() === name.normalize("NFKC").toLowerCase());
      if (existing) ids.push(existing.id);
      else {
        const created = { id: `group-${Date.now().toString(36)}`, name, sourceIds: [] as string[] };
        groups = [...groups, created];
        ids.push(created.id);
      }
    }
    return {
      ...base,
      groups: groups.map((g) => ids.includes(g.id)
        ? { ...g, sourceIds: [...new Set([...g.sourceIds, ...importedIds])] }
        : g),
    };
  }, [importSelection]);
  const activeId = sources.find((s) => s.id === prefs.activePluginId)?.id ?? sources[0]?.id ?? "";

  const doImport = useCallback(async () => {
    const text = draft.trim();
    if (!text || importing) return;
    setImporting(true);
    setImportErr("");
    try {
      const result = await importNovelSources(text);
      markEnteredNovel();
      // 分组与订阅记录一次写入：此前两次 onPrefs 用同一旧 prefs 展开，
      // URL 导入时后一次会覆盖分组分配。
      let nextPrefs = applyImportGroups(prefs, result.imported.map((src) => src.id));
      if (/^https?:\/\//.test(text)) {
        nextPrefs = { ...nextPrefs, lastImportUrl: text, subscriptionSourceIds: result.imported.map((src) => src.id) };
      }
      if (nextPrefs !== prefs) onPrefs(nextPrefs);
      toast(tr("novel.importedCount", result.imported.length), "ok");
      setDraft("");
      setImportExpanded(false);
      onChanged();
      if (result.imported.length > 0 && !embedded) onClose();
    } catch (e) {
      setImportErr(novelErrorText(e));
    } finally {
      setImporting(false);
    }
  }, [applyImportGroups, draft, embedded, importing, onChanged, onClose, onPrefs, prefs, toast]);

  const doRemove = useCallback(async (source: NovelSourceInfo) => {
    try {
      await removeNovelSource(source.id);
      toast(tr("novel.removedSource", source.name), "ok");
      onChanged();
      return true;
    } catch (e) {
      toast(novelErrorText(e), "info");
      return false;
    }
  }, [onChanged, toast]);

  const activate = useCallback((source: NovelSourceInfo | null) => {
    onPrefs({
      ...prefs,
      activePluginId: source?.id ?? "",
      recentPluginIds: source
        ? [source.id, ...prefs.recentPluginIds.filter((id) => id !== source.id)].slice(0, 8)
        : prefs.recentPluginIds,
    });
    notifyLibrarySourceChanged("novel");
    if (source) toast(tr("settings.enabled", source.name), "ok");
  }, [onPrefs, prefs, toast]);

  const runCheck = useCallback(async (source: NovelSourceInfo) => {
    setChecks((prev) => ({ ...prev, [source.id]: { state: "running", version: source.version } }));
    const started = Date.now();
    try {
      const home = await novelHome(source.id, { force: true });
      const count = home.items.length + home.sections.reduce((n, sec) => n + sec.items.length, 0);
      if (count === 0) throw new Error(tr("settings.checkDidNotPass"));
      writeNovelCheck(source, "passed", Date.now() - started, count);
      setChecks((prev) => ({
        ...prev,
        [source.id]: { state: "passed", version: source.version, ms: Date.now() - started, count },
      }));
      return true;
    } catch (e) {
      writeNovelCheck(source, "failed");
      setChecks((prev) => ({
        ...prev,
        [source.id]: { state: "failed", version: source.version, error: novelErrorText(e) },
      }));
      return false;
    }
  }, []);

  const checkAll = useCallback(async () => {
    if (checkingAll) return;
    setCheckingAll(true);
    let passed = 0;
    for (const source of sources) {
      if (await runCheck(source)) passed++;
    }
    setCheckingAll(false);
    toast(tr("source.checkedPassedNotPassed", sources.length, sources.length, passed, sources.length - passed), "info");
  }, [checkingAll, runCheck, sources, toast]);

  /* 管理页（含设置内嵌，open 恒 false 认 embedded）：同步持久化检测
     记录到列表，并自动检测新导入/未检测过的源，导入后即有状态。 */
  const managerSourcesKey = sources.map((src) => `${src.id}@${src.version}`).join("|");
  useEffect(() => {
    if (!open && !embedded) return;
    const syncRecords = () => {
      const records = readNovelChecks();
      setChecks((prev) => {
        let next = prev;
        for (const src of sources) {
          const record = records[src.id];
          if (record?.version !== src.version) continue;
          const current = prev[src.id];
          if (current?.version === src.version && current.state === record.result) continue;
          if (current?.state === "running" && current.version === src.version) continue;
          if (next === prev) next = { ...prev };
          next[src.id] = { state: record.result, version: src.version, ms: record.ms, count: record.count };
        }
        return next;
      });
    };
    syncRecords();
    autoCheckNovelSources(sources, syncRecords);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, embedded, managerSourcesKey]);

  const checkSourceUpdate = useCallback(async (source: NovelSourceInfo) => {
    try {
      const result = await importNovelSources(source.updateUrls[0]);
      const updated = result.imported.find((s) => s.id === source.id);
      onChanged();
      toast(updated && updated.version !== source.version
        ? tr("novel.sourceUpdated", updated.version)
        : tr("novel.sourceUpToDate"), "ok");
    } catch (e) {
      toast(novelErrorText(e), "info");
    }
  }, [onChanged, toast]);

  const updateSubscription = useCallback(async () => {
    if (!prefs.lastImportUrl || updating) return;
    // 更新订阅不展开导入面板（importing 会让 showImportCard 展开），用独立状态
    setUpdating(true);
    setUpdateProgress({ done: 0, total: 0 });
    try {
      const result = await importNovelSources(prefs.lastImportUrl, (next) => setUpdateProgress((prev) => prev && prev.total > 0 ? { done: Math.max(prev.done, next.done), total: Math.max(prev.total, next.total) } : next));
      const nextIds = result.imported.map((src) => src.id);
      // 订阅同步删源：上次订阅记录的源不在新订阅里就移除；
      // 旧版本没记录时，按 updateUrls 与订阅地址同目录识别订阅源
      // （仓库删源后更新订阅能清掉），手动导入的其他源不动。
      const subDir = prefs.lastImportUrl.slice(0, prefs.lastImportUrl.lastIndexOf("/") + 1);
      const ownedIds = prefs.subscriptionSourceIds.length > 0
        ? prefs.subscriptionSourceIds
        : sources.filter((src) => src.updateUrls.some((u) => u.startsWith(subDir))).map((src) => src.id);
      const removed = ownedIds.filter((id) => !nextIds.includes(id));
      for (const id of removed) {
        await removeNovelSource(id).catch(() => {});
      }
      onPrefs({
        ...prefs,
        subscriptionSourceIds: nextIds,
        activePluginId: removed.includes(prefs.activePluginId) ? (nextIds[0] ?? "") : prefs.activePluginId,
        recentPluginIds: prefs.recentPluginIds.filter((id) => !removed.includes(id)),
        groups: prefs.groups.map((g) => ({ ...g, sourceIds: g.sourceIds.filter((id) => !removed.includes(id)) })),
      });
      onChanged();
      setImportExpanded(false);
      const versionList = formatI18nList(result.imported.map((src) => `${src.name} v${src.version}`));
      toast(removed.length > 0
        ? tr("novel.subscriptionSyncedVersions", result.imported.length, versionList, removed.length)
        : tr("novel.subscriptionUpdatedVersions", result.imported.length, versionList), "ok");
    } catch (e) {
      toast(novelErrorText(e), "info");
    } finally {
      setUpdating(false);
      setUpdateProgress(null);
      setImportExpanded(false);
    }
  }, [updating, onChanged, onPrefs, prefs, sources, toast]);


  const filtered = sources.filter((source) => {
    if (groupFilter.startsWith("group-")) {
      const group = prefs.groups.find((g) => g.id === groupFilter);
      if (!group?.sourceIds.includes(source.id)) return false;
    }
    const q = query.trim().toLowerCase();
    return !q || source.name.toLowerCase().includes(q);
  });

  const selectedSources = sources.filter((s) => selectedIds.has(s.id));

  const removeSelected = useCallback(async () => {
    for (const source of selectedSources) {
      await removeNovelSource(source.id).catch(() => {});
    }
    setConfirmBatch(false);
    setManaging(false);
    setSelectedIds(new Set());
    onChanged();
    toast(tr("account.removedSourcesCount", selectedSources.length), "info");
  }, [onChanged, selectedSources, toast]);

  const pasteClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setDraft(text);
    } catch { /* 剪贴板不可用时静默，用户可手动粘贴 */ }
  }, []);

  const body = (
    <div className="novel-manage space-y-2.5">
      <SystemCoverRow />
      {showImportCard && (
        <Surface className={embedded ? "rounded-(--r-md) bg-s2 border border-[var(--ios-edge)] p-4 space-y-3" : "ios-surface rounded-(--r-md) bg-s2 p-3.5 space-y-2.5"}>
          <div className={`src-import-header ${isMobile ? "is-mobile" : ""}`}>
            <span className="text-[13px] font-semibold text-on">{tr("novel.importSources")}</span>
            <div className={`src-import-actions ${isMobile ? "is-mobile" : ""}`} data-count={2}>
              <Button variant="secondary" disabled={importing} onClick={() => void pasteClipboard()} className={`${NOVEL_SOURCE_ACTION} src-import-action-btn inline-flex items-center justify-center gap-1.5`}>
                <IClipboard size={14} />
                <span>{tr("source.paste")}</span>
              </Button>
              <Button variant="secondary" disabled={importing} onClick={() => fileRef.current?.click()} className={`${NOVEL_SOURCE_ACTION} src-import-action-btn inline-flex items-center justify-center gap-1.5`}>
                <IFileText size={14} />
                <span>{tr("source.file")}</span>
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,.hgsrc,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void file.text().then(setDraft).catch(() => {});
                  e.target.value = "";
                }}
              />
            </div>
          </div>
          <NovelGroupPicker
            groups={prefs.groups}
            value={importSelection}
            onChange={setImportGroups}
            disabled={importing}
          />
          <TextArea
            aria-label={tr("novel.importSources")}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={tr("novel.importPlaceholder")}
            className={`w-full h-20 p-2.5 rounded-(--r-sm) bg-s3 ${isMobile ? "text-[16px]" : "text-[12px]"} text-on font-mono resize-none`}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {importErr && <p role="alert" className="text-[12px] text-danger break-words">{importErr}</p>}
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              disabled={importing || !draft.trim()}
              onClick={() => void doImport()}
              className={`${embedded ? `w-auto min-w-[148px] ${isMobile ? "min-h-11" : "min-h-9"}` : `flex-1 ${isMobile ? "min-h-11" : "min-h-10"}`} px-5 text-[13px] font-semibold`}
            >
              {importing ? tr("novel.importing") : tr("common.import")}
            </Button>
            {sources.length > 0 && !importing && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => { setImportExpanded(false); setDraft(""); setImportErr(""); }}
                className={NOVEL_SOURCE_ACTION}
              >
                {tr("common.cancel")}
              </Button>
            )}
          </div>
        </Surface>
      )}

      <div className="px-1 flex items-center justify-between gap-2">
        <div className="text-[12px] font-semibold text-dim">
          {tr("i18n.installed")}{sources.length > 0 ? ` (${sources.length})` : ""}
        </div>
        <div className="flex items-center gap-2">
          {sources.length > 0 && !managing && !showImportCard && prefs.lastImportUrl && (
            <Button variant="secondary" disabled={updating} onClick={() => void updateSubscription()} className={NOVEL_SOURCE_ACTION}>
              <SubscriptionUpdateButtonLabel progress={updateProgress} idleLabel={tr("novel.updateSubscription")} />
            </Button>
          )}
          {sources.length > 0 && !managing && !showImportCard && (
            <Button variant="primary" disabled={updating} onClick={() => setImportExpanded(true)} className={NOVEL_SOURCE_ACTION}>
              {tr("novel.importSources")}
            </Button>
          )}
          {sources.length >= 2 && (
            <Button
              variant="secondary"
              disabled={updating}
              onClick={() => { setManaging((on) => !on); setSelectedIds(new Set()); setConfirmBatch(false); }}
              className={NOVEL_SOURCE_ACTION}
            >
              {managing ? tr("common.done") : tr("common.batchManage")}
            </Button>
          )}
        </div>
      </div>

      <SubscriptionUpdateProgressBar progress={updateProgress} />

      {/* 动态显示照视频源 SourceManager showFilterSelect：有分组（或搜索中/
          已选筛选）才显示「全部」下拉行；没分组时管理分组进工具行，
          与一键检测两半（小说无站点 Cookie，不放假按钮）。 */}
      {sources.length > 0 && !managing && (() => {
        const showFilterSelect = prefs.groups.length > 0 || Boolean(query.trim()) || groupFilter !== "all";
        const showGroupsTool = !showFilterSelect;
        return (
          <div className={`src-installed-tools ${isMobile ? "is-mobile" : ""}`} data-count={(showGroupsTool ? 1 : 0) + 2}>
            <Button
              variant="secondary"
              className={`${NOVEL_SOURCE_ACTION} src-installed-tool-btn inline-flex items-center justify-center`}
              onClick={() => setCookieManagerOpen(true)}
            >
              {tr("source.cookieManagerButton")}
            </Button>
            {showGroupsTool && (
              <Button
                variant="secondary"
                className={`${NOVEL_SOURCE_ACTION} src-installed-tool-btn inline-flex items-center justify-center`}
                onClick={() => setGroupsOpen(true)}
              >
                {tr("source.manageGroups")}
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={checkingAll}
              className={`${NOVEL_SOURCE_ACTION} src-installed-tool-btn inline-flex items-center justify-center`}
              onClick={() => void checkAll()}
            >
              {checkingAll ? tr("network.testing") : tr("source.checkAllSources")}
            </Button>
          </div>
        );
      })()}

      {!managing && !checkingAll && sources.length >= 2 && sources.some((src) => checks[src.id]?.state === "failed") && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="danger"
            onClick={() => {
              const failed = sources.filter((src) => checks[src.id]?.state === "failed");
              setQuery(""); setGroupFilter("all");
              setSelectedIds(new Set(failed.map((src) => src.id)));
              setConfirmBatch(false); setManaging(true);
            }}
            className={`${NOVEL_SOURCE_ACTION} px-3`}
          >
            {tr("source.cleanUpFailed", sources.filter((src) => checks[src.id]?.state === "failed").length)}
          </Button>
        </div>
      )}

      {sources.length > 0 && (
        <LocalSearchInput
          value={query}
          onChange={setQuery}
          placeholder={tr("novel.searchInstalledSources")}
          ariaLabel={tr("novel.searchInstalledSources")}
          clearLabel={tr("common.clearSearch")}
        />
      )}

      {sources.length > 0 && (prefs.groups.length > 0 || Boolean(query.trim()) || groupFilter !== "all") && (
        <div className="flex items-center flex-wrap gap-2">
          <SourceSelect
            label={tr("novel.filterSources")}
            value={groupFilter}
            onChange={setGroupFilter}
            className="flex-1 min-w-[168px]"
            groups={[
              { options: [
                { value: "all", label: tr("common.all") },
              ] },
              ...(prefs.groups.length ? [{
                label: tr("source.customGroups"),
                options: prefs.groups.map((g) => ({ value: g.id, label: g.name })),
              }] : []),
            ]}
          />
          {!managing && (
            <Button
              variant="secondary"
              className={isMobile ? "min-h-12 text-[13px] font-medium" : "min-h-[38px] text-[13px] font-medium"}
              onClick={() => setGroupsOpen(true)}
            >
              {tr("source.manageGroups")}
            </Button>
          )}
        </div>
      )}

      {managing && confirmBatch && selectedSources.length > 0 && (
        <div role="alertdialog" aria-label={tr("account.batchRemove")} className="rounded-(--r-md) bg-danger/10 ring-1 ring-danger/40 p-3 space-y-2">
          <p className="text-[12.5px] font-medium text-on">{tr("novel.removeSelectedSources", selectedSources.length)}</p>
          <div className="flex items-center gap-3 pt-0.5">
            <Button variant="secondary" autoFocus onClick={() => setConfirmBatch(false)} className={`flex-1 ${NOVEL_SOURCE_ACTION}`}>
              {tr("common.cancel")}
            </Button>
            <Button variant="danger" onClick={() => void removeSelected()} className={`flex-1 px-5 ${NOVEL_SOURCE_ACTION}`}>
              {tr("common.remove2")}
            </Button>
          </div>
        </div>
      )}
      {managing && !confirmBatch && sources.length > 0 && (
        <div className={`src-batch-bar rounded-(--r-md) bg-s2/80 border border-[var(--ios-edge)] p-2.5 space-y-2 ${isMobile ? "is-mobile" : ""}`}>
          <div className={`src-batch-select-row ${isMobile ? "is-mobile" : ""}`}>
            <Button variant="secondary" className={`${NOVEL_SOURCE_ACTION} src-batch-btn`}
              onClick={() => setSelectedIds(new Set(filtered.map((s) => s.id)))}>
              {tr("common.selectAll")}
            </Button>
            <Button variant="secondary" className={`${NOVEL_SOURCE_ACTION} src-batch-btn`}
              onClick={() => setSelectedIds(new Set(filtered.filter((s) => s.id !== activeId).map((s) => s.id)))}>
              {tr("source.inactive")}
            </Button>
            <Button variant="secondary" className={`${NOVEL_SOURCE_ACTION} src-batch-btn`}
              onClick={() => setSelectedIds(new Set())}>
              {tr("common.clear")}
            </Button>
          </div>
          <div className={`src-batch-commit-row ${isMobile ? "is-mobile" : ""}`}>
            <Button
              variant="danger"
              disabled={selectedSources.length === 0}
              onClick={() => setConfirmBatch(true)}
              className={`${NOVEL_SOURCE_ACTION} src-batch-btn px-3`}
            >
              {tr("source.removeSelected", selectedSources.length)}
            </Button>
          </div>
        </div>
      )}

      {sources.length === 0 ? (
        <Surface className="rounded-(--r-md) bg-s2 p-4 text-center space-y-2.5">
          <div className="text-[12px] text-mut">{tr("novel.noSources")}</div>
          <div className="text-[12px] text-mut">{tr("novel.noSourcesHint")}</div>
        </Surface>
      ) : filtered.length === 0 ? (
        <Surface className="rounded-(--r-md) bg-s2 p-4 text-center text-[12px] text-mut">
          {tr("settings.noMatchingSourcesFound")}
        </Surface>
      ) : (
        <div className="novel-source-list">
          {filtered.map((source) => {
            const isActive = source.id === activeId;
            const rawCheck = checks[source.id];
            const check = rawCheck && (!rawCheck.version || rawCheck.version === source.version) ? rawCheck : undefined;
            const groupNames = prefs.groups.filter((g) => g.sourceIds.includes(source.id));
            if (managing) {
              const checked = selectedIds.has(source.id);
              return (
                <Surface key={source.id} className={`src-card ${isActive ? "is-active" : ""}`}>
                  <label className="src-card-head cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(source.id)) next.delete(source.id);
                        else next.add(source.id);
                        return next;
                      })}
                      className="shrink-0 w-5 h-5 accent-[var(--accent)]"
                    />
                    <SourceIconBadge
                      source={{ id: source.id, origins: source.origins }}
                      displayName={source.name}
                      active={isActive}
                      size="md"
                    />
                    <div className="src-card-id">
                      <div className="src-card-title-row">
                        <span className="src-card-name">{source.name}</span>
                        <span className="src-badge src-badge-ver">v{source.version}</span>
                        {isActive && (
                          <span className="src-badge src-badge-active">
                            <ICheck size={11} strokeWidth={2.4} /> {tr("common.active")}
                          </span>
                        )}
                      </div>
                      {source.description && (
                        <div className="text-[11.5px] text-mut truncate mt-0.5">{source.description}</div>
                      )}
                    </div>
                  </label>
                </Surface>
              );
            }
            return (
              <Surface
                key={source.id}
                className={`src-card ${isActive ? "is-active" : ""} ${menuSourceId === source.id ? "is-menu-open" : ""}`}
              >
                <div className="src-card-head">
                  <SourceIconBadge
                    source={{ id: source.id, origins: source.origins }}
                    displayName={source.name}
                    active={isActive}
                    size="md"
                  />
                  <div className="src-card-id">
                    <div className="src-card-title-row">
                      <span className="src-card-name">{source.name}</span>
                      <span className="src-badge src-badge-ver">v{source.version}</span>
                      {isActive && (
                        <span className="src-badge src-badge-active">
                          <ICheck size={11} strokeWidth={2.4} /> {tr("common.active")}
                        </span>
                      )}
                      {groupNames.map((g) => (
                        <span key={g.id} className="src-badge src-badge-group max-w-full">
                          <span className="truncate">{g.name}</span>
                        </span>
                      ))}
                    </div>
                    {source.description && (
                      <div className="text-[11.5px] text-mut truncate mt-0.5">{source.description}</div>
                    )}
                  </div>
                  <div className="src-card-actions">
                    {isActive ? null : (
                      <Button
                        variant="primary"
                        onClick={() => activate(source)}
                        className="src-card-btn"
                      >
                        {tr("common.enable")}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      disabled={check?.state === "running"}
                      onClick={() => void runCheck(source)}
                      className="src-card-btn"
                    >
                      {tr("source.test")}
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={tr("source.moreActions")}
                      title={tr("source.moreActions")}
                      aria-haspopup="menu"
                      aria-expanded={menuSourceId === source.id}
                      onClick={() => setMenuSourceId((id) => (id === source.id ? null : source.id))}
                      className="src-card-more"
                    >
                      <IMore size={16} />
                    </Button>
                  </div>
                </div>
                {menuSourceId === source.id && (
                  <div role="menu" aria-label={tr("source.moreActions")} className="src-action-sheet-list">
                    {!isActive && (
                      <Button
                        role="menuitem"
                        className="src-menu-item"
                        onClick={() => { setMenuSourceId(null); activate(source); }}
                      >
                        {tr("common.enable")}
                      </Button>
                    )}
                    {source.updateUrls.length > 0 && (
                      <Button
                        role="menuitem"
                        className="src-menu-item"
                        onClick={() => { setMenuSourceId(null); void checkSourceUpdate(source); }}
                      >
                        {tr("common.checkForUpdates")}
                      </Button>
                    )}
                    <Button
                      role="menuitem"
                      className="src-menu-item text-danger"
                      onClick={() => { setMenuSourceId(null); setConfirmRemove(source); }}
                    >
                      {tr("common.remove")}
                    </Button>
                  </div>
                )}
                {check?.state === "running" ? (
                  <div className="src-card-checking" role="status">{tr("network.testing")}</div>
                ) : check && (
                  <div className="src-card-result" role="status">
                    <div className="src-card-result-row">
                      <span className={check.state === "passed" ? "text-mint font-medium" : "text-danger font-medium"}>
                        {check.state === "passed"
                          ? (check.ms != null ? tr("source.okMsItems", check.ms, check.count ?? 0) : tr("settings.checkPassed"))
                          : tr("settings.checkDidNotPass")}
                      </span>
                    </div>
                    {check.state === "failed" && check.error && (
                      <div className="src-card-result-reason">{check.error}</div>
                    )}
                  </div>
                )}
              </Surface>
            );
          })}
        </div>
      )}
    </div>
  );

  const confirm = (
    <ConfirmDialog
      open={(embedded || open) && confirmRemove !== null}
      onClose={() => setConfirmRemove(null)}
      title={tr("novel.removeSourceTitle")}
      body={confirmRemove ? (
        <p className="break-words">{tr("novel.removeSourceConfirm", confirmRemove.name)}</p>
      ) : ""}
      confirmLabel={tr("common.remove2")}
      danger
      onConfirm={async () => {
        if (!confirmRemove) return;
        if (await doRemove(confirmRemove)) setConfirmRemove(null);
      }}
    />
  );

  const cookieSheet = cookieManagerOpen ? (
    <Suspense fallback={null}>
      <SiteCookieManagerModal open={cookieManagerOpen} onClose={() => setCookieManagerOpen(false)} />
    </Suspense>
  ) : null;

  const groupsSheet = (
    <Sheet open={groupsOpen} onClose={() => setGroupsOpen(false)} label={tr("source.manageGroups")}>
      <DialogHeader title={tr("source.manageGroups")} onClose={() => setGroupsOpen(false)} />
      <div className="scroll-y overflow-y-auto px-4 pb-4 space-y-3">
        <div className="flex items-center gap-2">
          <input
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder={tr("novel.newGroupName")}
            aria-label={tr("novel.newGroupName")}
            className="flex-1 min-w-0 h-10 px-3 rounded-(--r-sm) bg-s3 text-[14px] text-on outline-none"
          />
          <Button
            variant="primary"
            disabled={!newGroupName.trim()}
            className={NOVEL_SOURCE_ACTION}
            onClick={() => {
              const name = newGroupName.trim();
              if (!name) return;
              onPrefs({
                ...prefs,
                groups: [...prefs.groups, { id: `group-${Date.now().toString(36)}`, name, sourceIds: [] }],
              });
              setNewGroupName("");
            }}
          >
            {tr("novel.createGroup")}
          </Button>
        </div>
        {prefs.groups.length === 0 ? (
          <p className="text-[13px] text-mut px-1 py-2">{tr("novel.noGroupsYet")}</p>
        ) : prefs.groups.map((group) => (
          <Surface key={group.id} className="ios-surface rounded-(--r-md) bg-s2 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold text-on truncate">{group.name}</span>
              <Button
                variant="secondary"
                className="shrink-0 min-h-9 px-3 text-[12px] font-medium text-danger"
                onClick={() => onPrefs({ ...prefs, groups: prefs.groups.filter((g) => g.id !== group.id) })}
              >
                {tr("common.remove")}
              </Button>
            </div>
            {sources.map((source) => (
              <label key={source.id} className="flex items-center gap-2.5 min-h-9 cursor-pointer">
                <input
                  type="checkbox"
                  checked={group.sourceIds.includes(source.id)}
                  onChange={() => {
                    const inGroup = group.sourceIds.includes(source.id);
                    onPrefs({
                      ...prefs,
                      groups: prefs.groups.map((g) => g.id === group.id
                        ? { ...g, sourceIds: inGroup ? g.sourceIds.filter((id) => id !== source.id) : [...g.sourceIds, source.id] }
                        : g),
                    });
                  }}
                  className="shrink-0 w-5 h-5 accent-[var(--accent)]"
                />
                <span className="text-[13.5px] text-on truncate">{source.name}</span>
              </label>
            ))}
          </Surface>
        ))}
      </div>
    </Sheet>
  );

  if (embedded) {
    return (
      <>
        {/* 照视频源 SourceManager embedded 容器 px-5 py-4，内容不贴卡边 */}
        <div className="px-5 py-4">{body}</div>
        {confirm}
        {groupsSheet}
        {cookieSheet}
      </>
    );
  }
  const content = (
    <div data-sheet-body="" className={`src-panel-root flex flex-col min-h-0 ${isMobile ? "max-h-full" : "max-h-[82dvh]"}`}>
      <DialogHeader
        title={tr("novel.sources")}
        leading={<span className="ios-setting-icon"><ILink size={18} /></span>}
        onClose={onClose}
      />
      <div className="scroll-y overflow-y-auto p-4">{body}</div>
      {confirm}
      {groupsSheet}
      {cookieSheet}
    </div>
  );
  return isMobile ? (
    <Sheet open={open} onClose={onClose} label={tr("novel.sources")} avoidNativeKeyboard>{content}</Sheet>
  ) : (
    <Modal open={open} onClose={onClose} label={tr("novel.sources")} width={720}>{content}</Modal>
  );
}

/* 设置页「小说源」同级入口复用同一管理组件：宽屏内嵌、移动端 sheet。 */
export function NovelSourceManageSheet({
  open, onClose, embedded = false,
}: {
  open: boolean;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [sources, setSources] = useState<NovelSourceInfo[]>([]);
  const refresh = useCallback(() => {
    listNovelSources().then(setSources).catch(() => setSources([]));
  }, []);
  useEffect(() => {
    if (open || embedded) refresh();
  }, [embedded, open, refresh]);
  return (
    <NovelManageSheet
      open={open}
      onClose={onClose}
      embedded={embedded}
      sources={sources}
      prefs={prefs}
      onPrefs={setPrefs}
      onChanged={refresh}
    />
  );
}


/* ================= 自定义编辑（书名/封面/标签，一个入口） ================= */

function NovelEditSheet({
  open, onClose, pluginId, novelId, originalTitle, author, cover,
}: {
  open: boolean;
  onClose: () => void;
  pluginId: string;
  novelId: string;
  originalTitle: string;
  author: string;
  cover: string;
}) {
  const toast = useToast();
  const customMap = useNovelCustomMap();
  const custom = customMap[novelBookKey(pluginId, novelId)];
  const [titleDraft, setTitleDraft] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const snapshot = { title: originalTitle, author, cover };

  useEffect(() => {
    if (open) {
      setTitleDraft(custom?.title ?? originalTitle);
      setTagDraft("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const fail = () => toast(tr("novel.customSaveFailed"), "info");
  const saveTitle = () => {
    if (!titleDraft.trim()) return;
    if (!setNovelCustomTitle(pluginId, novelId, titleDraft, snapshot)) fail();
  };
  const onCoverPick = async (file: File | undefined) => {
    if (!file) return;
    const dataUrl = await fileToCoverDataUrl(file);
    if (!dataUrl) { toast(tr("novel.coverUploadFailed"), "info"); return; }
    if (!setNovelCustomCover(pluginId, novelId, dataUrl, snapshot)) fail();
  };
  const addTag = () => {
    const tag = tagDraft.trim();
    if (!tag) return;
    if (!setNovelCustomTags(pluginId, novelId, [...(custom?.tags ?? []), tag], snapshot)) fail();
    setTagDraft("");
  };

  return (
    <Sheet open={open} onClose={onClose} label={tr("novel.editBook")}>
      <DialogHeader title={tr("novel.editBook")} onClose={onClose} />
      <div className="novel-edit-body">
        <label className="novel-edit-label" htmlFor="novel-custom-title">{tr("novel.customTitle")}</label>
        <Input
          id="novel-custom-title"
          value={titleDraft}
          placeholder={originalTitle}
          onChange={(e) => setTitleDraft(e.target.value)}
        />
        <div className="novel-edit-actions">
          <Button className="novel-primary-btn" disabled={!titleDraft.trim()} onClick={saveTitle}>
            {tr("common.save")}
          </Button>
          {custom?.title && (
            <Button className="novel-secondary-btn" onClick={() => { setTitleDraft(originalTitle); if (!setNovelCustomTitle(pluginId, novelId, "", snapshot)) fail(); }}>
              {tr("novel.restoreOriginalTitle")}
            </Button>
          )}
        </div>

        <div className="novel-edit-label">{tr("novel.customCover")}</div>
        <div className="novel-edit-actions">
          <Button className="novel-secondary-btn" onClick={() => fileRef.current?.click()}>
            {tr("novel.uploadCover")}
          </Button>
          {custom?.cover && (
            <Button className="novel-secondary-btn" onClick={() => { if (!setNovelCustomCover(pluginId, novelId, "", snapshot)) fail(); }}>
              {tr("novel.removeCustomCover")}
            </Button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => { void onCoverPick(e.target.files?.[0]); e.target.value = ""; }}
        />

        <div className="novel-edit-label">{tr("novel.customTags")}</div>
        {(custom?.tags?.length ?? 0) > 0 && (
          <div className="novel-tag-row novel-edit-tags">
            {custom?.tags?.map((tag) => (
              <span key={tag} className="novel-tag is-custom">
                {tag}
                <Button
                  aria-label={`${tr("common.remove")} ${tag}`}
                  className="novel-tag-remove"
                  onClick={() => { if (!setNovelCustomTags(pluginId, novelId, (custom?.tags ?? []).filter((t) => t !== tag), snapshot)) fail(); }}
                >
                  <IClose size={11} />
                </Button>
              </span>
            ))}
          </div>
        )}
        <div className="novel-edit-tag-add">
          <Input
            value={tagDraft}
            placeholder={tr("novel.tagPlaceholder")}
            aria-label={tr("novel.customTags")}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") addTag(); }}
          />
          <Button className="novel-secondary-btn" disabled={!tagDraft.trim()} onClick={addTag}>
            {tr("common.add")}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

function NovelChapterRenameSheet({
  chapter, pluginId, novelId, snapshot, onClose,
}: {
  chapter: NovelChapter | null;
  pluginId: string;
  novelId: string;
  snapshot: { title: string; author: string; cover: string };
  onClose: () => void;
}) {
  const toast = useToast();
  const customMap = useNovelCustomMap();
  const [draft, setDraft] = useState("");
  useEffect(() => {
    if (chapter) {
      setDraft(customMap[novelBookKey(pluginId, novelId)]?.chapters?.[chapter.id]?.title ?? chapter.title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter?.id]);
  if (!chapter) return null;
  const hasCustom = Boolean(customMap[novelBookKey(pluginId, novelId)]?.chapters?.[chapter.id]);
  const save = (value: string) => {
    if (!setNovelCustomChapterTitle(pluginId, novelId, chapter.id, value, chapter.title, snapshot)) {
      toast(tr("novel.customSaveFailed"), "info");
      return;
    }
    onClose();
  };
  return (
    <Sheet open onClose={onClose} label={tr("novel.renameChapter")}>
      <DialogHeader title={tr("novel.renameChapter")} onClose={onClose} />
      <div className="novel-edit-body">
        <label className="novel-edit-label" htmlFor="novel-chapter-title">{chapter.title}</label>
        <Input
          id="novel-chapter-title"
          value={draft}
          placeholder={chapter.title}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="novel-edit-actions">
          <Button className="novel-primary-btn" disabled={!draft.trim()} onClick={() => save(draft)}>
            {tr("common.save")}
          </Button>
          {hasCustom && (
            <Button className="novel-secondary-btn" onClick={() => save("")}>
              {tr("novel.restoreOriginalChapter")}
            </Button>
          )}
          <Button className="novel-secondary-btn" onClick={onClose}>{tr("common.cancel")}</Button>
        </div>
      </div>
    </Sheet>
  );
}

/* ================= 详情 ================= */

export function NovelDetailPage({
  pluginId, novelId, title, cover: coverUrl, onBack, wide,
}: {
  pluginId: string;
  novelId: string;
  title: string;
  cover?: string;
  onBack: () => void;
  wide: boolean;
}) {
  const { push } = useNavigationActions();
  const [detail, setDetail] = useState<NovelDetail | null>(() => peekNovelDetail(pluginId, novelId));
  const coverTargetRef = usePosterTransitionTarget(`novel:${pluginId}:${novelId}`, Boolean(detail));
  const [err, setErr] = useState("");
  const [reloadSeq, setReloadSeq] = useState(0);
  const [reversed, setReversed] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [chapterEditMode, setChapterEditMode] = useState(false);
  const [chaptersMenuOpen, setChaptersMenuOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<NovelChapter | null>(null);
  const customMap = useNovelCustomMap();
  const [favorites, setFavorites] = useState<NovelFavorite[]>(() => readNovelFavorites());
  const [progressTick, setProgressTick] = useState(0);
  useEffect(() => {
    const bump = () => setProgressTick((n) => n + 1);
    window.addEventListener("hg:novel-progress-changed", bump);
    return () => window.removeEventListener("hg:novel-progress-changed", bump);
  }, []);
  const progress = useMemo(
    () => readNovelProgressMap()[novelProgressKey(pluginId, novelId)] ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pluginId, novelId, progressTick],
  );
  void wide;

  /* 追更角标清除下沉到详情页：从我的页/搜索/小说页任一入口点开都清，
     不再只靠小说页 openItem。 */
  useEffect(() => {
    const updates = readNovelUpdates();
    const updateKey = `${pluginId}|${novelId}`;
    if (updates[updateKey]?.hasUpdate) {
      updates[updateKey] = { ...updates[updateKey], hasUpdate: false };
      writeNovelUpdates(updates);
      window.dispatchEvent(new CustomEvent("hg:novel-updates-changed"));
    }
  }, [pluginId, novelId]);

  useEffect(() => {
    let cancelled = false;
    /* SWR：重开详情/追更已拉过先出缓存，后台刷新最新章节；失败保留缓存。 */
    const cached = peekNovelDetail(pluginId, novelId);
    setDetail(cached);
    setErr("");
    novelDetail(pluginId, novelId, title, coverUrl ?? "")
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch((e) => {
        if (!cancelled && !cached) setErr(novelErrorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [coverUrl, novelId, pluginId, reloadSeq, title]);

  const favorited = isNovelFavorite(favorites, pluginId, novelId);
  const favSparkle = useFavSparkle();
  const toggleFavorite = useCallback(() => {
    if (!favorited) favSparkle.trigger();
    const next = favorited
      ? favorites.filter((f) => !(f.pluginId === pluginId && f.novelId === novelId))
      : [{
          pluginId,
          novelId,
          title: detail?.title ?? title,
          cover: detail?.cover ?? coverUrl ?? "",
          addedAt: Date.now(),
        }, ...favorites];
    setFavorites(next);
    writeNovelFavorites(next);
  }, [coverUrl, detail, favorited, favorites, novelId, pluginId, title]);

  const openChapter = useCallback((chapter: NovelChapter, chapters: NovelChapter[]) => {
    push({
      kind: "novelReader",
      pluginId,
      novelId,
      novelTitle: novelDisplayTitle(pluginId, novelId, detail?.title ?? title),
      cover: detail?.cover ?? coverUrl ?? "",
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      chapters,
    });
  }, [coverUrl, detail, novelId, pluginId, push, title]);

  const chapters = detail?.chapters ?? [];
  const shownChapters = reversed ? [...chapters].reverse() : chapters;
  const continueChapter = progress
    ? chapters.find((c) => c.id === progress.chapterId) ?? null
    : null;
  const originalTitle = detail?.title ?? title;
  const displayTitle = novelDisplayTitle(pluginId, novelId, originalTitle);
  const customBook = customMap[novelBookKey(pluginId, novelId)];
  const systemCoverOn = useNovelSystemCover();
  const snapshot = { title: originalTitle, author: detail?.author ?? "", cover: detail?.cover ?? coverUrl ?? "" };
  const chapterLabel = (chapter: NovelChapter) =>
    novelChapterDisplayTitle(pluginId, novelId, chapter.id, chapter.title);
  const statusText = detail?.status === "completed"
    ? tr("novel.completed")
    : detail?.status === "ongoing"
      ? tr("novel.ongoing")
      : "";

  return (
    <div
      className="novel-root"
      onClick={(e) => {
        // 改名编辑模式：点空白处（非按钮/菜单/输入框）退出；点章节仍是改名，不误触跳转
        if (!chapterEditMode || chaptersMenuOpen || renameTarget || editOpen) return;
        if ((e.target as HTMLElement).closest("button, a, input, textarea, select, [role='menu']")) return;
        setChapterEditMode(false);
      }}
    >
      <header className="novel-subheader">
        <Button className="novel-icon-btn" aria-label={tr("common.back")} onClick={onBack}>
          <IBack size={21} />
        </Button>
        <h1 className="novel-subtitle">{displayTitle}</h1>
        <Button
          className="novel-icon-btn"
          aria-label={tr("novel.editBook")}
          onClick={() => setEditOpen(true)}
        >
          <IFileText size={19} />
        </Button>
        <Button
          className="novel-icon-btn"
          aria-label={tr("common.favorite")}
          aria-pressed={favorited}
          onClick={toggleFavorite}
        >
          {favorited ? <IStarF size={20} className="hg-gold" /> : <IStar size={20} />}
          {favSparkle.node}
        </Button>
      </header>

      <div className="novel-scroll">
        {!detail && !err ? (
          <PosterGridSkeleton count={wide ? 5 : 3} wide={wide} />
        ) : err ? (
          <Empty
            icon={<IRefresh size={26} />}
            title={tr("novel.loadFailed")}
            sub={err}
            action={tr("common.retry")}
            onAction={() => setReloadSeq((n) => n + 1)}
          />
        ) : detail ? (
          <div className="novel-detail">
            <div className="novel-detail-head">
              <span ref={coverTargetRef} className="novel-detail-cover">
                <Img src={detail.cover} sourceId={pluginId} alt="" className="novel-card-img" fallbackCover={{ title: displayTitle, author: detail.author || undefined, force: true, customSrc: customBook?.cover }} />
              </span>
              <div className="novel-detail-meta">
                <h2>{displayTitle}</h2>
                {detail.author && <p>{tr("novel.author", detail.author)}</p>}
                {(statusText || detail.latestChapter) && (
                  <p>{[statusText, detail.latestChapter].filter(Boolean).join(" · ")}</p>
                )}
                {(detail.tags.length > 0 || (customBook?.tags?.length ?? 0) > 0) && (
                  <div className="novel-tag-row">
                    {customBook?.tags?.map((tag) => (
                      <span key={`custom-${tag}`} className="novel-tag is-custom">{tag}</span>
                    ))}
                    {detail.tags.map((tag) => (
                      <span key={tag} className="novel-tag">{tag}</span>
                    ))}
                  </div>
                )}
                {chapters.length > 0 && (
                  <Button
                    className="novel-primary-btn novel-continue-btn"
                    onClick={() => openChapter(continueChapter ?? chapters[0], chapters)}
                  >
                    {continueChapter
                      ? tr("novel.continueReading", chapterLabel(continueChapter))
                      : tr("novel.readStart")}
                  </Button>
                )}
              </div>
            </div>
            {detail.desc && <p className="novel-detail-desc">{detail.desc}</p>}

            <div className="novel-chapters-head">
              <div className="relative shrink-0">
                <Button
                  type="button"
                  data-novel-chapters-menu=""
                  aria-haspopup="menu"
                  aria-expanded={chaptersMenuOpen}
                  disabled={chapters.length === 0}
                  onClick={() => setChaptersMenuOpen((v) => !v)}
                  className="novel-chapters-title pressable"
                >
                  <h3>{tr("novel.chapters", chapters.length)}</h3>
                </Button>
                {chaptersMenuOpen && chapters.length > 0 && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setChaptersMenuOpen(false)} />
                    <div
                      role="menu"
                      data-novel-chapters-menu-list=""
                      className="ios-sort-menu"
                      style={{ left: 0, right: "auto", top: "calc(100% + 4px)", width: 168, padding: 6 }}
                    >
                      <Button
                        type="button"
                        role="menuitem"
                        aria-pressed={chapterEditMode}
                        onClick={() => { setChapterEditMode((v) => !v); setChaptersMenuOpen(false); }}
                      >
                        <IFileText size={15} aria-hidden="true" />
                        {chapterEditMode ? tr("novel.doneEditChapters") : tr("novel.editChapters")}
                      </Button>
                    </div>
                  </>
                )}
              </div>
              {chapters.length > 1 && (
                <Button className="novel-text-btn" onClick={() => setReversed((v) => !v)}>
                  {reversed ? tr("novel.chaptersAsc") : tr("novel.chaptersDesc")}
                </Button>
              )}
            </div>
            {chapters.length === 0 ? (
              <Empty icon={<IBook size={26} />} title={tr("novel.noChapters")} />
            ) : (
              <div className="novel-chapter-grid">
                {shownChapters.map((chapter) => (
                  <Button
                    key={chapter.id}
                    className={`novel-chapter-btn ${progress?.chapterId === chapter.id ? "is-current" : ""}${chapterEditMode ? " is-editing" : ""}`}
                    onClick={() => (chapterEditMode ? setRenameTarget(chapter) : openChapter(chapter, chapters))}
                  >
                    {chapterLabel(chapter)}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
      <NovelEditSheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        pluginId={pluginId}
        novelId={novelId}
        originalTitle={originalTitle}
        author={detail?.author ?? ""}
        cover={detail?.cover ?? coverUrl ?? ""}
      />
      <NovelChapterRenameSheet
        chapter={renameTarget}
        pluginId={pluginId}
        novelId={novelId}
        snapshot={snapshot}
        onClose={() => setRenameTarget(null)}
      />
    </div>
  );
}

/* ================= 阅读器 ================= */

export function NovelReaderPage({
  pluginId, novelId, novelTitle, cover: coverUrl, chapterId, chapterTitle, chapters: initialChapters, onBack, wide,
}: {
  pluginId: string;
  novelId: string;
  novelTitle: string;
  cover?: string;
  chapterId: string;
  chapterTitle: string;
  chapters: NovelChapter[];
  onBack: () => void;
  wide: boolean;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [chapters, setChapters] = useState<NovelChapter[]>(initialChapters);
  const [current, setCurrent] = useState<NovelChapter>({ id: chapterId, title: chapterTitle });
  const [paragraphs, setParagraphs] = useState<string[] | null>(null);
  const [err, setErr] = useState("");
  const [reloadSeq, setReloadSeq] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const restoredRef = useRef(false);
  const flip = prefs.readerMode === "flip";
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageW, setPageW] = useState(0);
  const pagesRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  useNovelCustomMap();
  const displayNovelTitle = novelDisplayTitle(pluginId, novelId, novelTitle);
  const chapterLabel = (chapter: NovelChapter) =>
    novelChapterDisplayTitle(pluginId, novelId, chapter.id, chapter.title);
  void wide;

  const chapterIndex = chapters.findIndex((c) => c.id === current.id);
  const prevChapter = chapterIndex > 0 ? chapters[chapterIndex - 1] : null;
  const nextChapter =
    chapterIndex >= 0 && chapterIndex < chapters.length - 1 ? chapters[chapterIndex + 1] : null;

  useEffect(() => {
    if (chapters.length > 1) return;
    let cancelled = false;
    novelDetail(pluginId, novelId, novelTitle, coverUrl ?? "")
      .then((detail) => {
        if (!cancelled && detail.chapters.length > 0) setChapters(detail.chapters);
      })
      .catch(() => { /* 目录补拉失败不挡阅读 */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginId, novelId]);

  const persistProgress = useCallback((scrollRatio: number) => {
    saveNovelProgress({
      pluginId,
      novelId,
      title: novelTitle,
      cover: coverUrl ?? "",
      chapterId: current.id,
      chapterTitle: current.title,
      scrollRatio,
      pageIndex: 0,
      updatedAt: Date.now(),
    });
  }, [coverUrl, current.id, current.title, novelId, novelTitle, pluginId]);

  useEffect(() => {
    let cancelled = false;
    setParagraphs(null);
    setErr("");
    restoredRef.current = false;
    novelPages(pluginId, novelId, current.id)
      .then((result) => {
        if (cancelled) return;
        setParagraphs(result.paragraphs);
        const progress = readNovelProgressMap()[novelProgressKey(pluginId, novelId)];
        if (!progress || progress.chapterId !== current.id) persistProgress(0);
      })
      .catch((e) => {
        if (!cancelled) setErr(novelErrorText(e));
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id, novelId, pluginId, reloadSeq]);

  /* 下一章预读：本章正文到手后闲置预拉下一章（只一章），翻章秒出。 */
  useEffect(() => {
    if (!paragraphs || !nextChapter) return;
    const timer = window.setTimeout(() => {
      void novelPages(pluginId, novelId, nextChapter.id).catch(() => { /* 预读失败静默 */ });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [nextChapter, novelId, paragraphs, pluginId]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    const ratio = max > 0 ? el.scrollTop / max : 0;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => persistProgress(ratio), 400);
  }, [persistProgress]);

  useEffect(() => {
    if (!paragraphs || restoredRef.current) return;
    const progress = readNovelProgressMap()[novelProgressKey(pluginId, novelId)];
    restoredRef.current = true;
    if (!progress || progress.chapterId !== current.id || progress.scrollRatio <= 0) return;
    const timer = window.setTimeout(() => {
      const el = scrollRef.current;
      if (el && el.scrollHeight > el.clientHeight) {
        el.scrollTop = progress.scrollRatio * (el.scrollHeight - el.clientHeight);
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [current.id, novelId, paragraphs, pluginId]);

  const goChapter = useCallback((chapter: NovelChapter | null) => {
    if (!chapter) return;
    setCurrent(chapter);
    setPage(0);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  /* 仿真翻页：CSS 分栏分页，量容器宽与正文总宽算页数 */
  useEffect(() => {
    if (!flip || !paragraphs) return;
    const measure = () => {
      const box = pagesRef.current;
      const article = articleRef.current;
      if (!box || !article) return;
      const w = Math.min(716, Math.max(240, box.clientWidth - 44));
      setPageW(w);
      requestAnimationFrame(() => {
        const total = article.scrollWidth;
        const count = Math.max(1, Math.round((total + 44) / (w + 44)));
        setPageCount(count);
        setPage((p) => Math.min(p, count - 1));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (pagesRef.current) ro.observe(pagesRef.current);
    return () => ro.disconnect();
  }, [flip, paragraphs, prefs.readerFontSize, prefs.readerLineHeight, current.id]);

  const turnPage = useCallback((dir: 1 | -1) => {
    const next = page + dir;
    if (next >= pageCount) {
      if (nextChapter) goChapter(nextChapter);
      return;
    }
    if (next < 0) {
      if (prevChapter) goChapter(prevChapter);
      return;
    }
    setPage(next);
    persistProgress(pageCount > 1 ? next / (pageCount - 1) : 0);
  }, [goChapter, nextChapter, page, pageCount, persistProgress, prevChapter]);

  useEffect(() => {
    if (!prefs.readerAutoScroll || !paragraphs) return;
    const timer = window.setInterval(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop += prefs.readerAutoSpeed;
    }, 50);
    return () => window.clearInterval(timer);
  }, [paragraphs, prefs.readerAutoScroll, prefs.readerAutoSpeed]);

  return (
    <div className="novel-root novel-reader" data-reader-theme={prefs.readerTheme}>
      <header className="novel-subheader">
        <Button className="novel-icon-btn" aria-label={tr("common.back")} onClick={onBack}>
          <IBack size={21} />
        </Button>
        <div className="novel-reader-heading">
          <h1 className="novel-subtitle">{chapterLabel(current)}</h1>
          <span className="novel-reader-novel">{displayNovelTitle}</span>
        </div>
        <Button className="novel-text-btn" aria-label={tr("novel.directory")} onClick={() => setDirectoryOpen(true)}>
          {tr("novel.directory")}
        </Button>
        <Button className="novel-icon-btn" aria-label={tr("novel.readerSettings")} onClick={() => setSettingsOpen(true)}>
          <ISettings size={20} />
        </Button>
      </header>

      {paragraphs === null && !err ? (
        <div className="novel-center"><Loader label={tr("common.loading")} /></div>
      ) : err ? (
        <div className="novel-scroll">
          <Empty
            icon={<IRefresh size={26} />}
            title={tr("novel.loadFailed")}
            sub={err}
            action={tr("common.retry")}
            onAction={() => setReloadSeq((n) => n + 1)}
          />
        </div>
      ) : paragraphs && paragraphs.length === 0 ? (
        <div className="novel-scroll">
          <Empty icon={<IBook size={26} />} title={tr("novel.noPages")} />
        </div>
      ) : paragraphs ? flip ? (
        <div className="novel-reader-pages" ref={pagesRef}>
          <div className="novel-reader-pageclip" style={{ width: pageW ? pageW + 44 : undefined }}>
          <article
            ref={articleRef}
            className="novel-reader-text novel-reader-flip"
            style={{
              fontSize: prefs.readerFontSize,
              lineHeight: prefs.readerLineHeight,
              /* 亮度=1 不挂 filter：常驻 filter 逼整篇正文离屏渲染，滚动重绘变贵 */
              filter: prefs.readerBrightness < 1 ? `brightness(${prefs.readerBrightness})` : undefined,
              columnWidth: pageW || undefined,
              width: pageW ? pageW + 44 : undefined,
              transform: pageW ? `translateX(${-page * (pageW + 44)}px)` : undefined,
            }}
          >
            <h2 className="novel-reader-chapter-title">{chapterLabel(current)}</h2>
            {paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </article>
          </div>
          <div key={page} className="novel-page-curl" aria-hidden="true" />
          <Button type="button" className="novel-flip-zone is-prev" aria-label={tr("novel.prevPage")} onClick={() => turnPage(-1)} />
          <Button type="button" className="novel-flip-zone is-next" aria-label={tr("novel.nextPage")} onClick={() => turnPage(1)} />
          <div className="novel-page-indicator">{page + 1} / {pageCount}</div>
        </div>
      ) : (
        <div className="novel-reader-scroll" ref={scrollRef} onScroll={onScroll}>
          <article
            className="novel-reader-text"
            style={{
              fontSize: prefs.readerFontSize,
              lineHeight: prefs.readerLineHeight,
              filter: prefs.readerBrightness < 1 ? `brightness(${prefs.readerBrightness})` : undefined,
            }}
          >
            <h2 className="novel-reader-chapter-title">{chapterLabel(current)}</h2>
            {paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
            <div className="novel-reader-footer">
              {prevChapter && (
                <Button className="novel-secondary-btn" onClick={() => goChapter(prevChapter)}>
                  {tr("novel.prevChapter")}
                </Button>
              )}
              {nextChapter ? (
                <Button className="novel-primary-btn" onClick={() => goChapter(nextChapter)}>
                  {tr("novel.nextChapter")} · {chapterLabel(nextChapter)}
                </Button>
              ) : (
                <span className="novel-reader-end">{tr("novel.lastChapter")}</span>
              )}
            </div>
          </article>
        </div>
      ) : null}
      <Sheet open={directoryOpen} onClose={() => setDirectoryOpen(false)} label={tr("novel.chapters", chapters.length)}>
        <DialogHeader title={tr("novel.chapters", chapters.length)} onClose={() => setDirectoryOpen(false)} />
        <div className="scroll-y overflow-y-auto px-4 pb-4">
          <div className="novel-chapter-grid">
            {chapters.map((chapter) => (
              <Button
                key={chapter.id}
                className={`novel-chapter-btn ${current.id === chapter.id ? "is-current" : ""}`}
                onClick={() => { setDirectoryOpen(false); goChapter(chapter); }}
              >
                {chapterLabel(chapter)}
              </Button>
            ))}
          </div>
        </div>
      </Sheet>
      {settingsOpen && (
      <Sheet open={settingsOpen} onClose={() => setSettingsOpen(false)} label={tr("novel.readerSettings")}>
          <DialogHeader title={tr("novel.readerSettings")} onClose={() => setSettingsOpen(false)} />
          <div className="novel-reader-settings">
            <div className="novel-setting-row">
              <span>{tr("novel.readerMode")}</span>
              <SegmentedControl
                aria-label={tr("novel.readerMode")}
                activeIndex={flip ? 1 : 0}
              >
                {([["scroll", tr("novel.readerScroll")], ["flip", tr("novel.readerFlip")]] as const).map(([value, label]) => (
                  <Button key={value} type="button" aria-pressed={prefs.readerMode === value}
                    onClick={() => { setPage(0); setPrefs({ ...prefs, readerMode: value }); }}>
                    {label}
                  </Button>
                ))}
              </SegmentedControl>
            </div>
            <div className="novel-setting-row">
              <span>{tr("novel.readerTheme")}</span>
              <div className="novel-reader-theme-row" role="group" aria-label={tr("novel.readerTheme")}>
                {([
                  ["official", tr("novel.readerTheme.official"), "var(--p-bg)", "var(--p-on)"],
                  ["green", tr("novel.readerTheme.green"), "#cfe0cb", "#243528"],
                  ["paper", tr("novel.readerTheme.paper"), "#f2e7cf", "#43382a"],
                  ["night", tr("novel.readerTheme.night"), "#101a2e", "#c9d6ee"],
                  ["rose", tr("novel.readerTheme.rose"), "#f5e1de", "#4a3038"],
                ] as const).map(([value, label, chipBg, chipFg]) => (
                  <Button
                    key={value}
                    type="button"
                    className="novel-reader-theme-swatch"
                    aria-pressed={prefs.readerTheme === value}
                    data-reader-theme-option={value}
                    onClick={() => setPrefs({ ...prefs, readerTheme: value })}
                  >
                    <span className="novel-reader-theme-chip" style={{ background: chipBg, color: chipFg }}>字</span>
                    <span>{label}</span>
                  </Button>
                ))}
              </div>
            </div>
            <label className="novel-setting-row">
              <span>{tr("novel.readerFontSize")}</span>
              <input type="range" min={13} max={28} step={1} value={prefs.readerFontSize}
                onChange={(e) => setPrefs({ ...prefs, readerFontSize: Number(e.target.value) })} />
            </label>
            <label className="novel-setting-row">
              <span>{tr("novel.readerLineHeight")}</span>
              <input type="range" min={1.4} max={2.6} step={0.1} value={prefs.readerLineHeight}
                onChange={(e) => setPrefs({ ...prefs, readerLineHeight: Number(e.target.value) })} />
            </label>
            <label className="novel-setting-row">
              <span>{tr("novel.readerBrightness")}</span>
              <input type="range" min={0.4} max={1} step={0.05} value={prefs.readerBrightness}
                onChange={(e) => setPrefs({ ...prefs, readerBrightness: Number(e.target.value) })} />
            </label>
            <div className="novel-setting-row">
              <span>{tr("novel.readerAutoScroll")}</span>
              <Toggle on={prefs.readerAutoScroll} onChange={(on) => setPrefs({ ...prefs, readerAutoScroll: on })} label={tr("novel.readerAutoScroll")} />
            </div>
            <label className="novel-setting-row">
              <span>{tr("novel.readerAutoSpeed")}</span>
              <input type="range" min={1} max={5} step={1} value={prefs.readerAutoSpeed}
                onChange={(e) => setPrefs({ ...prefs, readerAutoSpeed: Number(e.target.value) })} />
            </label>
          </div>
        </Sheet>
      )}
    </div>
  );
}
