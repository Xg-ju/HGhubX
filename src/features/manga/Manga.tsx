/* 漫画：版式与源体系对照视频侧——发现页套分类页（标题行+源胶囊、Hero
   轮播、频道 chips、分区横滑），源切换/管理套视频源 sheet，源包与视频源
   同一格式（kind="manga"）。不内置任何源，源由用户导入。 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cover, isMobile } from "../../shared/api/api";
import type { VideoCard } from "../../shared/api/types";
import { useNavigationActions, useToast } from "../../shared/model/store";
import { Button, Surface, TextArea } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import { ConfirmDialog, DialogHeader, Empty, Img, Modal, Sheet, Toggle } from "../../shared/ui/ui";
import { MediaCard } from "../../shared/ui/cards";
import { CollectionLink, CollectionLinks } from "../../shared/ui/CollectionLink";
import { HorizontalShelf } from "../../shared/ui/HorizontalShelf";
import { LocalSearchInput } from "../../shared/ui/LocalSearchInput";
import { SourceIconBadge } from "../../shared/ui/SourceIconBadge";
import {
  IAward, IBack, IBook, ICheck, IChevR, IChevronDown, IClock, IClose, IFlame,
  IHeart, IHeartF, IHistory, ILayers, ILink, IRefresh, ISearch, ISpark, IStar,
} from "../../shared/ui/icons";
import { tr } from "../../shared/i18n";
import { CategoryHeroCarousel } from "../category/CategoryHeroCarousel";
import type { CategoryHeroSlide } from "../category/categoryOverview";
import {
  importMangaSources, listMangaSources, mangaCategory, mangaDetail, mangaErrorText,
  mangaHome, mangaPages, mangaSearch, removeMangaSource,
  type MangaCategory, type MangaChapter, type MangaDetail, type MangaItem,
  type MangaSection, type MangaSourceInfo,
} from "./api";
import {
  isMangaFavorite, markEnteredManga, readMangaFavorites, readMangaHistory,
  readMangaPrefs, readMangaProgressMap, mangaProgressKey, saveMangaProgress,
  writeMangaFavorites, writeMangaPrefs,
  type MangaFavorite, type MangaPrefs, type MangaProgress,
} from "./storage";
import "./manga.css";
import "../settings/source-manager.css";

const IMPORT_INPUT_KEY = "hghubx_manga_import_input_v1";
const CATEGORY_ICONS = [IFlame, IClock, ISpark, IAward, IStar, ILayers];

function usePrefs(): [MangaPrefs, (next: MangaPrefs) => void] {
  const [prefs, setPrefs] = useState<MangaPrefs>(() => readMangaPrefs());
  const update = useCallback((next: MangaPrefs) => {
    setPrefs(next);
    writeMangaPrefs(next);
  }, []);
  return [prefs, update];
}

function visibleSources(sources: MangaSourceInfo[], prefs: MangaPrefs): MangaSourceInfo[] {
  return prefs.showAdult ? sources : sources.filter((s) => !s.adult);
}

/* ================= 漫画根页（对照视频分类页） ================= */

export default function Manga({ active, wide }: { active: boolean; wide: boolean }) {
  const { push } = useNavigationActions();
  const toast = useToast();
  const [prefs, setPrefs] = usePrefs();
  const [sources, setSources] = useState<MangaSourceInfo[] | null>(null);
  const [sourcesErr, setSourcesErr] = useState("");
  const [tab, setTab] = useState<"discover" | "shelf">("discover");
  const [categories, setCategories] = useState<MangaCategory[]>([]);
  const [sections, setSections] = useState<MangaSection[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [items, setItems] = useState<MangaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [searching, setSearching] = useState("");
  const [switchOpen, setSwitchOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const loadSeqRef = useRef(0);

  const shown = useMemo(
    () => (sources ? visibleSources(sources, prefs) : []),
    [sources, prefs],
  );
  const activeSource = shown.find((s) => s.id === prefs.activePluginId) ?? shown[0] ?? null;
  const activeId = activeSource?.id ?? "";
  const browsing = searching !== "" || categoryId !== null;

  const refreshSources = useCallback(async () => {
    try {
      const list = await listMangaSources();
      setSources(list);
      setSourcesErr("");
      if (list.length > 0) markEnteredManga();
    } catch (e) {
      setSources([]);
      setSourcesErr(mangaErrorText(e));
    }
  }, []);

  useEffect(() => {
    void refreshSources();
  }, [refreshSources]);

  useEffect(() => {
    if (active && sources !== null && sources.length === 0) void refreshSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const loadFirst = useCallback(async () => {
    if (!activeId) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setErr("");
    try {
      const result = searching
        ? await mangaSearch(activeId, searching, 1)
        : categoryId !== null
          ? await mangaCategory(activeId, categoryId, 1)
          : await mangaHome(activeId);
      if (loadSeqRef.current !== seq) return;
      setItems(result.items);
      setPage(1);
      setHasMore(result.hasMore);
      if (!searching && categoryId === null) {
        if (result.categories.length > 0) setCategories(result.categories);
        setSections(result.sections);
      }
    } catch (e) {
      if (loadSeqRef.current !== seq) return;
      setItems([]);
      setErr(mangaErrorText(e));
    } finally {
      if (loadSeqRef.current === seq) setLoading(false);
    }
  }, [activeId, categoryId, searching]);

  useEffect(() => {
    setCategories([]);
    setSections([]);
    setCategoryId(null);
    setSearching("");
    setKeyword("");
    setSearchOpen(false);
  }, [activeId]);

  useEffect(() => {
    if (tab === "discover") void loadFirst();
  }, [loadFirst, tab, reloadSeq]);

  const loadMore = useCallback(async () => {
    if (!activeId || loadingMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const result = searching
        ? await mangaSearch(activeId, searching, nextPage)
        : await mangaCategory(activeId, categoryId ?? categories[0]?.id ?? "", nextPage);
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...result.items.filter((item) => !seen.has(item.id))];
      });
      setPage(nextPage);
      setHasMore(result.hasMore && result.items.length > 0);
    } catch (e) {
      toast(mangaErrorText(e), "info");
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  }, [activeId, categories, categoryId, loadingMore, page, searching, toast]);

  const openItem = useCallback((pluginId: string, item: MangaItem) => {
    push({
      kind: "mangaDetail",
      pluginId,
      mangaId: item.id,
      title: item.title,
      cover: item.cover,
    });
  }, [push]);

  const selectSource = useCallback((source: MangaSourceInfo) => {
    setPrefs({
      ...prefs,
      activePluginId: source.id,
      recentPluginIds: [source.id, ...prefs.recentPluginIds.filter((id) => id !== source.id)].slice(0, 8),
    });
    toast(tr("settings.enabled", source.name), "ok");
  }, [prefs, setPrefs, toast]);

  const heroSlides = useMemo<CategoryHeroSlide[]>(() => {
    if (browsing) return [];
    return items.slice(0, 7).map((item, index) => ({
      video: {
        id: index + 1,
        series_id: item.id,
        title: item.title,
        cover: item.cover,
        description: item.author,
        tags: [],
        score: 0,
        episode_count: 0,
        total_episodes: 0,
        update_label: item.remarks || undefined,
        hot: 0,
        like_count: 0,
        collect_count: 0,
        comment_count: 0,
        is_finished: false,
        is_original: 0,
      } satisfies VideoCard,
      channelId: "",
      channelLabel: activeSource?.name ?? "",
      channelVideos: [],
    }));
  }, [activeSource?.name, browsing, items]);

  const openHeroSlide = useCallback((slide: CategoryHeroSlide) => {
    const item = items.find((entry) => entry.id === slide.video.series_id);
    if (item) openItem(activeId, item);
  }, [activeId, items, openItem]);

  const shelfSections = useMemo<MangaSection[]>(() => {
    if (sections.length > 0) return sections;
    if (items.length > 0) return [{ id: "", title: tr("manga.latest"), items }];
    return [];
  }, [items, sections]);

  return (
    <div className="ios-page absolute inset-0 bg-bg flex flex-col">
      <div className={`ios-page-heading ios-category-header shrink-0 ${scrolled ? "is-scrolled" : ""}`}>
        <div className="ios-category-heading-row">
          <div className="ios-category-heading-title">
            <h1 className="ios-page-title text-on shrink-0">{tr("nav.manga")}</h1>
            {categories.length > 0 && (
              <span className="text-[12.5px] font-medium text-mut whitespace-nowrap">
                {tr("manga.categoriesCount", categories.length)}
              </span>
            )}
          </div>
          <div className="manga-heading-actions">
            <div className="manga-tabs" role="tablist" aria-label={tr("nav.manga")}>
              <Button
                role="tab"
                aria-selected={tab === "discover"}
                className={`manga-tab ${tab === "discover" ? "is-active" : ""}`}
                onClick={() => setTab("discover")}
              >
                {tr("manga.discover")}
              </Button>
              <Button
                role="tab"
                aria-selected={tab === "shelf"}
                className={`manga-tab ${tab === "shelf" ? "is-active" : ""}`}
                onClick={() => setTab("shelf")}
              >
                {tr("manga.shelf")}
              </Button>
            </div>
            {tab === "discover" && activeSource && (
              <Button
                type="button"
                className="ios-icon-button pressable"
                aria-label={tr("manga.searchPlaceholder")}
                title={tr("manga.searchPlaceholder")}
                onClick={() => setSearchOpen((open) => !open)}
              >
                <ISearch size={18} />
              </Button>
            )}
            {activeSource && (
              <Button
                type="button"
                data-active-source-pill="header"
                aria-label={tr("manga.switchSourceCurrent", activeSource.name)}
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
        {tab === "discover" && searchOpen && activeSource && (
          <form
            className="manga-search-row"
            onSubmit={(e) => {
              e.preventDefault();
              setSearching(keyword.trim());
              setCategoryId(null);
            }}
          >
            <LocalSearchInput
              value={keyword}
              onChange={setKeyword}
              placeholder={tr("manga.searchPlaceholder")}
              ariaLabel={tr("manga.searchPlaceholder")}
              clearLabel={tr("common.clearSearch")}
            />
          </form>
        )}
      </div>

      <div
        className={`ios-category-shelves flex-1 scroll-y ${isMobile ? "pb-24" : "pb-8"} pt-1`}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
      >
        {sources === null ? (
          <div className="manga-center"><Loader label={tr("common.loading")} /></div>
        ) : sources.length === 0 ? (
          <Empty
            icon={<IBook size={26} />}
            title={tr("manga.noSources")}
            sub={sourcesErr || tr("manga.noSourcesHint")}
            action={tr("manga.importSources")}
            onAction={() => setManageOpen(true)}
          />
        ) : shown.length === 0 ? (
          <Empty
            icon={<IBook size={26} />}
            title={tr("manga.adultHidden")}
            sub={tr("manga.adultHiddenHint")}
            action={tr("manga.manageSources")}
            onAction={() => setManageOpen(true)}
          />
        ) : tab === "shelf" ? (
          <MangaShelf wide={wide} onOpen={openItem} />
        ) : loading ? (
          <div className="manga-center"><Loader label={tr("common.loading")} /></div>
        ) : err ? (
          <Empty
            icon={<IRefresh size={26} />}
            title={tr("manga.loadFailed")}
            sub={err}
            action={tr("common.retry")}
            onAction={() => setReloadSeq((n) => n + 1)}
          />
        ) : browsing ? (
          <>
            {!searching && categories.length > 0 && (
              <div className="manga-category-row" role="group" aria-label={tr("nav.categories")}>
                {categories.map((cat) => (
                  <Button
                    key={`${cat.group}|${cat.id}`}
                    aria-pressed={categoryId === cat.id}
                    onClick={() => setCategoryId(cat.id)}
                    className="ios-filter-pill shrink-0 whitespace-nowrap"
                  >
                    {cat.name}
                  </Button>
                ))}
              </div>
            )}
            {searching && (
              <div className="ios-channel-heading">
                <span className="flex-1 min-w-0">
                  <span role="heading" aria-level={2} className="ios-channel-heading-title">
                    {tr("manga.searchResults", searching)}
                  </span>
                </span>
                <Button
                  onClick={() => { setSearching(""); setKeyword(""); }}
                  className="ios-channel-heading-more pressable"
                >
                  <span className="truncate">{tr("common.cancel")}</span>
                  <IClose size={14} className="shrink-0" />
                </Button>
              </div>
            )}
            {items.length === 0 ? (
              <Empty icon={<ISearch size={26} />} title={tr("manga.emptyResult")} />
            ) : (
              <>
                <div className={`ios-media-grid ${wide ? "is-wide" : ""}`}>
                  {items.map((item) => (
                    <MangaCard
                      key={item.id}
                      item={item}
                      pluginId={activeId}
                      onOpen={() => openItem(activeId, item)}
                    />
                  ))}
                </div>
                {hasMore && (
                  <div className="manga-load-more">
                    <Button className="manga-secondary-btn" disabled={loadingMore} onClick={() => void loadMore()}>
                      {loadingMore ? tr("common.loading") : tr("manga.loadMore")}
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        ) : items.length === 0 && sections.length === 0 ? (
          <Empty icon={<ISearch size={26} />} title={tr("manga.emptyResult")} />
        ) : (
          <>
            {heroSlides.length >= 3 && (
              <CategoryHeroCarousel
                slides={heroSlides}
                showChannelLabel
                coverSourceId={activeId}
                onOpenSlide={openHeroSlide}
              />
            )}
            {categories.length > 0 && (
              <CollectionLinks className="ios-category-links mb-6" data-count={Math.min(categories.length, 8)}>
                {categories.slice(0, 8).map((cat, idx) => {
                  const EntryIcon = CATEGORY_ICONS[idx % CATEGORY_ICONS.length];
                  return (
                    <CollectionLink
                      key={`${cat.group}|${cat.id}`}
                      icon={<EntryIcon size={16} strokeWidth={1.8} />}
                      title={cat.name}
                      onClick={() => setCategoryId(cat.id)}
                    />
                  );
                })}
              </CollectionLinks>
            )}
            {shelfSections.map((section, sectionIndex) => (
              <section
                key={`${section.id}|${section.title}`}
                aria-label={section.title}
                className="mb-6 a-rise"
                style={{ animationDelay: `${Math.min(sectionIndex * 50, 300)}ms` }}
              >
                <div className="ios-channel-heading">
                  <span className="flex-1 min-w-0">
                    <span role="heading" aria-level={2} className="ios-channel-heading-title">
                      {section.title}
                    </span>
                  </span>
                  <Button
                    onClick={() => setCategoryId(section.id || categories[0]?.id || "")}
                    aria-label={`${tr("common.all")} · ${section.title}`}
                    className="ios-channel-heading-more pressable"
                  >
                    <span className="truncate">{tr("common.all")}</span>
                    <IChevR size={14} className="shrink-0" />
                  </Button>
                </div>
                <HorizontalShelf
                  label={tr("category.contentPreview", section.title)}
                  active={active}
                  itemCount={section.items.length}
                >
                  {section.items.map((item) => (
                    <div key={item.id} className="ios-row-card">
                      <MangaCard
                        item={item}
                        pluginId={activeId}
                        onOpen={() => openItem(activeId, item)}
                      />
                    </div>
                  ))}
                </HorizontalShelf>
              </section>
            ))}
          </>
        )}
      </div>

      <MangaSourceSwitcher
        open={switchOpen}
        onClose={() => setSwitchOpen(false)}
        sources={shown}
        activeId={activeId}
        recentIds={prefs.recentPluginIds}
        onSelect={(source) => {
          selectSource(source);
          setSwitchOpen(false);
        }}
        onManage={() => {
          setSwitchOpen(false);
          setManageOpen(true);
        }}
      />
      <MangaManageSheet
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        sources={sources ?? []}
        prefs={prefs}
        onPrefs={setPrefs}
        onChanged={() => {
          void refreshSources();
          setReloadSeq((n) => n + 1);
        }}
      />
    </div>
  );
}

const MangaCard = memo(function MangaCard({
  item, pluginId, onOpen,
}: {
  item: MangaItem;
  pluginId: string;
  onOpen: () => void;
}) {
  return (
    <MediaCard
      title={item.title}
      cover={item.cover}
      coverSourceId={pluginId}
      coverRole="post"
      episode={item.remarks || undefined}
      subtitle={item.author || undefined}
      onOpen={onOpen}
    />
  );
});

/* ================= 书架 ================= */

function MangaShelf({
  wide, onOpen,
}: {
  wide: boolean;
  onOpen: (pluginId: string, item: MangaItem) => void;
}) {
  const { push } = useNavigationActions();
  const [favorites] = useState<MangaFavorite[]>(() => readMangaFavorites());
  const [history] = useState<MangaProgress[]>(() => readMangaHistory());

  if (favorites.length === 0 && history.length === 0) {
    return (
      <Empty
        icon={<IHeart size={26} />}
        title={tr("manga.shelfEmpty")}
        sub={tr("manga.shelfEmptyHint")}
      />
    );
  }

  return (
    <div className="manga-shelf">
      {history.length > 0 && (
        <section className="mb-6">
          <div className="ios-channel-heading">
            <span className="flex-1 min-w-0">
              <span role="heading" aria-level={2} className="ios-channel-heading-title">
                {tr("manga.history")}
              </span>
            </span>
          </div>
          <div className={`ios-media-grid ${wide ? "is-wide" : ""}`}>
            {history.map((entry) => (
              <MediaCard
                key={`${entry.pluginId}|${entry.mangaId}`}
                title={entry.title}
                cover={entry.cover}
                coverSourceId={entry.pluginId}
                coverRole="post"
                subtitle={tr("manga.readTo", entry.chapterTitle)}
                onOpen={() => push({
                  kind: "mangaReader",
                  pluginId: entry.pluginId,
                  mangaId: entry.mangaId,
                  mangaTitle: entry.title,
                  cover: entry.cover,
                  chapterId: entry.chapterId,
                  chapterTitle: entry.chapterTitle,
                  chapters: [{ id: entry.chapterId, title: entry.chapterTitle }],
                })}
              />
            ))}
          </div>
        </section>
      )}
      {favorites.length > 0 && (
        <section className="mb-6">
          <div className="ios-channel-heading">
            <span className="flex-1 min-w-0">
              <span role="heading" aria-level={2} className="ios-channel-heading-title">
                {tr("common.favorite")}
              </span>
            </span>
          </div>
          <div className={`ios-media-grid ${wide ? "is-wide" : ""}`}>
            {favorites.map((fav) => (
              <MangaCard
                key={`${fav.pluginId}|${fav.mangaId}`}
                pluginId={fav.pluginId}
                item={{ id: fav.mangaId, title: fav.title, cover: fav.cover, remarks: "", author: "" }}
                onOpen={() => onOpen(fav.pluginId, {
                  id: fav.mangaId, title: fav.title, cover: fav.cover, remarks: "", author: "",
                })}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* ================= 切换漫画源（对照切换视频源 sheet） ================= */

function MangaSourceSwitcher({
  open, onClose, sources, activeId, recentIds, onSelect, onManage,
}: {
  open: boolean;
  onClose: () => void;
  sources: MangaSourceInfo[];
  activeId: string;
  recentIds: string[];
  onSelect: (source: MangaSourceInfo) => void;
  onManage: () => void;
}) {
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  useEffect(() => {
    if (!open) {
      setQuery("");
      setGroupFilter("all");
    }
  }, [open]);

  const groups = useMemo(() => {
    const seen: string[] = [];
    for (const source of sources) {
      for (const tag of source.tags) {
        if (!seen.includes(tag)) seen.push(tag);
      }
      if (source.adult && !seen.includes(tr("manga.adult"))) seen.push(tr("manga.adult"));
    }
    return seen;
  }, [sources]);
  const showDiscovery = sources.length > 6 || groups.length > 0;
  const filtered = sources.filter((source) => {
    if (groupFilter !== "all") {
      const inGroup = source.tags.includes(groupFilter)
        || (groupFilter === tr("manga.adult") && source.adult);
      if (!inGroup) return false;
    }
    const q = query.trim().toLowerCase();
    return !q || source.name.toLowerCase().includes(q);
  });
  const recent = recentIds
    .map((id) => sources.find((source) => source.id === id))
    .filter((source): source is MangaSourceInfo => source !== undefined && source.id !== activeId)
    .slice(0, 4);

  const content = (
    <div data-sheet-body="" className={`flex flex-col min-h-0 ${isMobile ? "max-h-full" : "max-h-[82dvh]"}`}>
      <DialogHeader title={tr("manga.switchSource")} onClose={onClose} />
      {sources.length === 0 ? (
        <div className="px-4 pt-3 pb-1">
          <Surface className="rounded-(--r-md) bg-s2 p-4 text-center space-y-2">
            <div className="text-[13px] text-mut">{tr("manga.noSources")}</div>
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
                    placeholder={tr("manga.searchSourcesPending")}
                    ariaLabel={tr("manga.searchSources")}
                    clearLabel={tr("common.clearSearch")}
                  />
                  {groups.length > 0 && (
                    <div
                      role="group"
                      aria-label={tr("settings.filterByGroup")}
                      className={isMobile ? "flex items-center gap-2 overflow-x-auto pb-0.5" : "flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto"}
                    >
                      {["all", ...groups].map((group) => (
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
                          {group === "all" ? tr("common.all") : group}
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
                {tr("manga.noMatchingSources")}
              </Surface>
            </div>
          ) : (
            <div
              role="radiogroup"
              aria-label={tr("manga.switchSource")}
              className="flex-1 min-h-0 scroll-y overflow-y-auto px-4 pt-1.5 pb-2 space-y-1.5"
            >
              {filtered.map((source) => {
                const isActive = source.id === activeId;
                const labels = [...source.tags, ...(source.adult ? [tr("manga.adult")] : [])];
                return (
                  <Button
                    key={source.id}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    onClick={() => (isActive ? onClose() : onSelect(source))}
                    className={`source-switch-row w-full min-h-12 px-3 py-2.5 rounded-(--r-md) text-left flex items-center justify-between gap-2.5 transition-colors pressable ${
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
          <span>{tr("manga.manageSources")}</span>
        </Button>
      </div>
    </div>
  );

  return isMobile ? (
    <Sheet open={open} onClose={onClose} label={tr("manga.switchSource")} avoidNativeKeyboard>{content}</Sheet>
  ) : (
    <Modal open={open} onClose={onClose} label={tr("manga.switchSource")} width={520}>{content}</Modal>
  );
}

/* ================= 管理漫画源（对照管理视频源） ================= */

function MangaManageSheet({
  open, onClose, sources, prefs, onPrefs, onChanged, embedded = false,
}: {
  open: boolean;
  onClose: () => void;
  sources: MangaSourceInfo[];
  prefs: MangaPrefs;
  onPrefs: (next: MangaPrefs) => void;
  onChanged: () => void;
  embedded?: boolean;
}) {
  const toast = useToast();
  const [input, setInput] = useState(() => {
    try {
      return localStorage.getItem(IMPORT_INPUT_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [importing, setImporting] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<MangaSourceInfo | null>(null);
  const [importErr, setImportErr] = useState("");
  const [query, setQuery] = useState("");

  const doImport = useCallback(async () => {
    const text = input.trim();
    if (!text || importing) return;
    setImporting(true);
    setImportErr("");
    try {
      const result = await importMangaSources(text);
      try {
        localStorage.setItem(IMPORT_INPUT_KEY, text);
      } catch { /* ignore */ }
      markEnteredManga();
      toast(tr("manga.importedCount", result.imported.length), "ok");
      onChanged();
      if (result.imported.length > 0 && !embedded) onClose();
    } catch (e) {
      setImportErr(mangaErrorText(e));
    } finally {
      setImporting(false);
    }
  }, [embedded, importing, input, onChanged, onClose, toast]);

  const doRemove = useCallback(async (source: MangaSourceInfo) => {
    try {
      await removeMangaSource(source.id);
      toast(tr("manga.removedSource", source.name), "ok");
      onChanged();
      return true;
    } catch (e) {
      toast(mangaErrorText(e), "info");
      return false;
    }
  }, [onChanged, toast]);

  const filtered = sources.filter((source) => {
    const q = query.trim().toLowerCase();
    return !q || source.name.toLowerCase().includes(q);
  });

  const body = (
    <div className="manga-manage">
      <Surface className="ios-surface rounded-(--r-md) bg-s2 p-3.5 space-y-2.5">
        <label className="manga-field-label" htmlFor="manga-import-input">
          {tr("manga.importSources")}
        </label>
        <p className="manga-field-hint">{tr("manga.importHint")}</p>
        <TextArea
          id="manga-import-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={tr("manga.importPlaceholder")}
          rows={3}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {importErr && <p className="manga-error-text" role="alert">{importErr}</p>}
        <Button
          variant="primary"
          className="w-full min-h-11 text-[13px] font-medium"
          disabled={importing || !input.trim()}
          onClick={() => void doImport()}
        >
          {importing ? tr("manga.importing") : tr("common.import")}
        </Button>
      </Surface>

      <div className="ios-settings-row">
        <span className="ios-setting-icon"><IBook size={16} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] text-on">{tr("manga.showAdult")}</div>
        </div>
        <Toggle
          on={prefs.showAdult}
          label={tr("manga.showAdult")}
          onChange={(on) => onPrefs({ ...prefs, showAdult: on })}
        />
      </div>

      {sources.length > 6 && (
        <LocalSearchInput
          value={query}
          onChange={setQuery}
          placeholder={tr("manga.searchSourcesPending")}
          ariaLabel={tr("manga.searchSources")}
          clearLabel={tr("common.clearSearch")}
        />
      )}

      {filtered.length > 0 && (
        <div className="manga-source-list">
          {filtered.map((source) => {
            const isActive = source.id === prefs.activePluginId;
            const labels = [...source.tags, ...(source.adult ? [tr("manga.adult")] : [])];
            return (
              <Surface
                key={source.id}
                className={`src-card ios-surface ${isActive ? "is-active" : ""}`}
              >
                <div className="src-card-head">
                  <SourceIconBadge
                    source={{ id: source.id, origins: source.origins }}
                    displayName={source.name}
                    active={isActive}
                    size="sm"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="src-card-title-row">
                      <span className="src-card-name">{source.name}</span>
                      <span className="src-badge src-badge-ver">v{source.version}</span>
                      {isActive && (
                        <span className="src-badge src-badge-active">
                          <ICheck size={11} strokeWidth={2.4} /> {tr("common.active")}
                        </span>
                      )}
                      {labels.map((label) => (
                        <span key={label} className="src-badge">{label}</span>
                      ))}
                    </div>
                    {source.description && (
                      <div className="src-card-id truncate">{source.description}</div>
                    )}
                  </div>
                  <Button
                    variant="secondary"
                    className="shrink-0 min-h-9 px-3 text-[12px] font-medium text-danger"
                    aria-label={`${tr("common.remove")} ${source.name}`}
                    onClick={() => setConfirmRemove(source)}
                  >
                    {tr("common.remove")}
                  </Button>
                </div>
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
      title={tr("manga.removeSourceTitle")}
      body={confirmRemove ? (
        <p className="break-words">{tr("manga.removeSourceConfirm", confirmRemove.name)}</p>
      ) : ""}
      confirmLabel={tr("common.remove2")}
      danger
      onConfirm={async () => {
        if (!confirmRemove) return;
        if (await doRemove(confirmRemove)) setConfirmRemove(null);
      }}
    />
  );

  if (embedded) {
    return (
      <>
        {body}
        {confirm}
      </>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} label={tr("manga.manageSources")} avoidNativeKeyboard>
      <DialogHeader title={tr("manga.manageSources")} onClose={onClose} />
      <div className="scroll-y overflow-y-auto px-4 pb-4">{body}</div>
      {confirm}
    </Sheet>
  );
}

/* 设置页「漫画源」同级入口复用同一管理组件：宽屏内嵌、移动端 sheet。 */
export function MangaSourceManageSheet({
  open, onClose, embedded = false,
}: {
  open: boolean;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [sources, setSources] = useState<MangaSourceInfo[]>([]);
  const refresh = useCallback(() => {
    listMangaSources().then(setSources).catch(() => setSources([]));
  }, []);
  useEffect(() => {
    if (open || embedded) refresh();
  }, [embedded, open, refresh]);
  return (
    <MangaManageSheet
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

/* ================= 详情 ================= */

export function MangaDetailPage({
  pluginId, mangaId, title, cover: coverUrl, onBack, wide,
}: {
  pluginId: string;
  mangaId: string;
  title: string;
  cover?: string;
  onBack: () => void;
  wide: boolean;
}) {
  const { push } = useNavigationActions();
  const [detail, setDetail] = useState<MangaDetail | null>(null);
  const [err, setErr] = useState("");
  const [reloadSeq, setReloadSeq] = useState(0);
  const [reversed, setReversed] = useState(true);
  const [favorites, setFavorites] = useState<MangaFavorite[]>(() => readMangaFavorites());
  const progress = useMemo(
    () => readMangaProgressMap()[mangaProgressKey(pluginId, mangaId)] ?? null,
    [pluginId, mangaId],
  );
  void wide;

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setErr("");
    mangaDetail(pluginId, mangaId, title, coverUrl ?? "")
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch((e) => {
        if (!cancelled) setErr(mangaErrorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [coverUrl, mangaId, pluginId, reloadSeq, title]);

  const favorited = isMangaFavorite(favorites, pluginId, mangaId);
  const toggleFavorite = useCallback(() => {
    const next = favorited
      ? favorites.filter((f) => !(f.pluginId === pluginId && f.mangaId === mangaId))
      : [{
          pluginId,
          mangaId,
          title: detail?.title ?? title,
          cover: detail?.cover ?? coverUrl ?? "",
          addedAt: Date.now(),
        }, ...favorites];
    setFavorites(next);
    writeMangaFavorites(next);
  }, [coverUrl, detail, favorited, favorites, mangaId, pluginId, title]);

  const openChapter = useCallback((chapter: MangaChapter, chapters: MangaChapter[]) => {
    push({
      kind: "mangaReader",
      pluginId,
      mangaId,
      mangaTitle: detail?.title ?? title,
      cover: detail?.cover ?? coverUrl ?? "",
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      chapters,
    });
  }, [coverUrl, detail, mangaId, pluginId, push, title]);

  const chapters = detail?.chapters ?? [];
  const shownChapters = reversed ? [...chapters].reverse() : chapters;
  const continueChapter = progress
    ? chapters.find((c) => c.id === progress.chapterId) ?? null
    : null;
  const statusText = detail?.status === "completed"
    ? tr("manga.completed")
    : detail?.status === "ongoing"
      ? tr("manga.ongoing")
      : "";

  return (
    <div className="manga-root">
      <header className="manga-subheader">
        <Button className="manga-icon-btn" aria-label={tr("common.back")} onClick={onBack}>
          <IBack size={21} />
        </Button>
        <h1 className="manga-subtitle">{detail?.title ?? title}</h1>
        <Button
          className="manga-icon-btn"
          aria-label={tr("common.favorite")}
          aria-pressed={favorited}
          onClick={toggleFavorite}
        >
          {favorited ? <IHeartF size={20} /> : <IHeart size={20} />}
        </Button>
      </header>

      <div className="manga-scroll">
        {!detail && !err ? (
          <div className="manga-center"><Loader label={tr("common.loading")} /></div>
        ) : err ? (
          <Empty
            icon={<IRefresh size={26} />}
            title={tr("manga.loadFailed")}
            sub={err}
            action={tr("common.retry")}
            onAction={() => setReloadSeq((n) => n + 1)}
          />
        ) : detail ? (
          <div className="manga-detail">
            <div className="manga-detail-head">
              <span className="manga-detail-cover">
                <Img src={detail.cover} sourceId={pluginId} alt="" className="manga-card-img" />
              </span>
              <div className="manga-detail-meta">
                <h2>{detail.title}</h2>
                {detail.author && <p>{tr("manga.author", detail.author)}</p>}
                {(statusText || detail.latestChapter) && (
                  <p>{[statusText, detail.latestChapter].filter(Boolean).join(" · ")}</p>
                )}
                {detail.tags.length > 0 && (
                  <div className="manga-tag-row">
                    {detail.tags.map((tag) => (
                      <span key={tag} className="manga-tag">{tag}</span>
                    ))}
                  </div>
                )}
                {chapters.length > 0 && (
                  <Button
                    className="manga-primary-btn manga-continue-btn"
                    onClick={() => openChapter(continueChapter ?? chapters[0], chapters)}
                  >
                    {continueChapter
                      ? tr("manga.continueReading", continueChapter.title)
                      : tr("manga.readStart")}
                  </Button>
                )}
              </div>
            </div>
            {detail.desc && <p className="manga-detail-desc">{detail.desc}</p>}

            <div className="manga-chapters-head">
              <h3>{tr("manga.chapters", chapters.length)}</h3>
              {chapters.length > 1 && (
                <Button className="manga-text-btn" onClick={() => setReversed((v) => !v)}>
                  {reversed ? tr("manga.chaptersAsc") : tr("manga.chaptersDesc")}
                </Button>
              )}
            </div>
            {chapters.length === 0 ? (
              <Empty icon={<IBook size={26} />} title={tr("manga.noChapters")} />
            ) : (
              <div className="manga-chapter-grid">
                {shownChapters.map((chapter) => (
                  <Button
                    key={chapter.id}
                    className={`manga-chapter-btn ${progress?.chapterId === chapter.id ? "is-current" : ""}`}
                    onClick={() => openChapter(chapter, chapters)}
                  >
                    {chapter.title}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ================= 阅读器 ================= */

export function MangaReaderPage({
  pluginId, mangaId, mangaTitle, cover: coverUrl, chapterId, chapterTitle, chapters: initialChapters, onBack, wide,
}: {
  pluginId: string;
  mangaId: string;
  mangaTitle: string;
  cover?: string;
  chapterId: string;
  chapterTitle: string;
  chapters: MangaChapter[];
  onBack: () => void;
  wide: boolean;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [chapters, setChapters] = useState<MangaChapter[]>(initialChapters);
  const [current, setCurrent] = useState<MangaChapter>({ id: chapterId, title: chapterTitle });
  const [images, setImages] = useState<string[] | null>(null);
  const [err, setErr] = useState("");
  const [reloadSeq, setReloadSeq] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const restoredRef = useRef(false);
  void wide;

  const chapterIndex = chapters.findIndex((c) => c.id === current.id);
  const prevChapter = chapterIndex > 0 ? chapters[chapterIndex - 1] : null;
  const nextChapter =
    chapterIndex >= 0 && chapterIndex < chapters.length - 1 ? chapters[chapterIndex + 1] : null;

  /* 从书架历史直达时章节表不全，补拉详情拿完整目录。 */
  useEffect(() => {
    if (chapters.length > 1) return;
    let cancelled = false;
    mangaDetail(pluginId, mangaId, mangaTitle, coverUrl ?? "")
      .then((detail) => {
        if (!cancelled && detail.chapters.length > 0) setChapters(detail.chapters);
      })
      .catch(() => { /* 目录补拉失败不挡阅读 */ });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginId, mangaId]);

  useEffect(() => {
    let cancelled = false;
    setImages(null);
    setErr("");
    restoredRef.current = false;
    const progress = readMangaProgressMap()[mangaProgressKey(pluginId, mangaId)];
    setPageIndex(
      progress && progress.chapterId === current.id ? Math.max(0, progress.pageIndex) : 0,
    );
    mangaPages(pluginId, mangaId, current.id)
      .then((result) => {
        if (!cancelled) setImages(result.images);
      })
      .catch((e) => {
        if (!cancelled) setErr(mangaErrorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [current.id, mangaId, pluginId, reloadSeq]);

  const persistProgress = useCallback((scrollRatio: number, nextPageIndex: number) => {
    saveMangaProgress({
      pluginId,
      mangaId,
      title: mangaTitle,
      cover: coverUrl ?? "",
      chapterId: current.id,
      chapterTitle: current.title,
      scrollRatio,
      pageIndex: nextPageIndex,
      updatedAt: Date.now(),
    });
  }, [coverUrl, current.id, current.title, mangaId, mangaTitle, pluginId]);

  /* 进入章节先记一笔，书架历史与继续阅读才有落点。 */
  useEffect(() => {
    if (images && images.length > 0) {
      const progress = readMangaProgressMap()[mangaProgressKey(pluginId, mangaId)];
      if (!progress || progress.chapterId !== current.id) persistProgress(0, 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || prefs.readerMode !== "scroll") return;
    const max = el.scrollHeight - el.clientHeight;
    const ratio = max > 0 ? el.scrollTop / max : 0;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => persistProgress(ratio, 0), 400);
  }, [persistProgress, prefs.readerMode]);

  /* 竖滑恢复上次位置：图片高度未定型前多试几次。 */
  useEffect(() => {
    if (!images || prefs.readerMode !== "scroll" || restoredRef.current) return;
    const progress = readMangaProgressMap()[mangaProgressKey(pluginId, mangaId)];
    if (!progress || progress.chapterId !== current.id || progress.scrollRatio <= 0) {
      restoredRef.current = true;
      return;
    }
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = scrollRef.current;
      tries += 1;
      if (el && el.scrollHeight > el.clientHeight) {
        el.scrollTop = progress.scrollRatio * (el.scrollHeight - el.clientHeight);
      }
      if (tries >= 6) {
        restoredRef.current = true;
        window.clearInterval(timer);
      }
    }, 350);
    return () => window.clearInterval(timer);
  }, [current.id, images, mangaId, pluginId, prefs.readerMode]);

  const goChapter = useCallback((chapter: MangaChapter | null) => {
    if (!chapter) return;
    setCurrent(chapter);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const goPage = useCallback((next: number) => {
    if (!images) return;
    const clamped = Math.max(0, Math.min(images.length - 1, next));
    setPageIndex(clamped);
    persistProgress(images.length > 1 ? clamped / (images.length - 1) : 0, clamped);
  }, [images, persistProgress]);

  useEffect(() => {
    if (prefs.readerMode !== "page") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") goPage(pageIndex + 1);
      if (e.key === "ArrowLeft") goPage(pageIndex - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goPage, pageIndex, prefs.readerMode]);

  return (
    <div className="manga-root manga-reader">
      <header className="manga-subheader">
        <Button className="manga-icon-btn" aria-label={tr("common.back")} onClick={onBack}>
          <IBack size={21} />
        </Button>
        <div className="manga-reader-heading">
          <h1 className="manga-subtitle">{current.title}</h1>
          <span className="manga-reader-manga">{mangaTitle}</span>
        </div>
        <div className="manga-tabs" role="group" aria-label={tr("manga.readerMode")}>
          <Button
            className={`manga-tab ${prefs.readerMode === "scroll" ? "is-active" : ""}`}
            aria-pressed={prefs.readerMode === "scroll"}
            onClick={() => setPrefs({ ...prefs, readerMode: "scroll" })}
          >
            {tr("manga.verticalScroll")}
          </Button>
          <Button
            className={`manga-tab ${prefs.readerMode === "page" ? "is-active" : ""}`}
            aria-pressed={prefs.readerMode === "page"}
            onClick={() => setPrefs({ ...prefs, readerMode: "page" })}
          >
            {tr("manga.pageMode")}
          </Button>
        </div>
      </header>

      {images === null && !err ? (
        <div className="manga-center"><Loader label={tr("common.loading")} /></div>
      ) : err ? (
        <div className="manga-scroll">
          <Empty
            icon={<IRefresh size={26} />}
            title={tr("manga.loadFailed")}
            sub={err}
            action={tr("common.retry")}
            onAction={() => setReloadSeq((n) => n + 1)}
          />
        </div>
      ) : images && images.length === 0 ? (
        <div className="manga-scroll">
          <Empty icon={<IBook size={26} />} title={tr("manga.noPages")} />
        </div>
      ) : images && prefs.readerMode === "scroll" ? (
        <div className="manga-reader-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="manga-reader-column">
            {images.map((url, index) => (
              <ReaderImage
                key={`${current.id}-${index}`}
                url={url}
                pluginId={pluginId}
                eager={index < 3}
              />
            ))}
            <div className="manga-reader-footer">
              {prevChapter && (
                <Button className="manga-secondary-btn" onClick={() => goChapter(prevChapter)}>
                  {tr("manga.prevChapter")}
                </Button>
              )}
              {nextChapter ? (
                <Button className="manga-primary-btn" onClick={() => goChapter(nextChapter)}>
                  {tr("manga.nextChapter")} · {nextChapter.title}
                </Button>
              ) : (
                <span className="manga-reader-end">{tr("manga.lastChapter")}</span>
              )}
            </div>
          </div>
        </div>
      ) : images ? (
        <div className="manga-reader-page">
          <ReaderImage
            key={`${current.id}-${pageIndex}`}
            url={images[Math.min(pageIndex, images.length - 1)]}
            pluginId={pluginId}
            eager
            page
          />
          <Button
            className="manga-page-zone is-left"
            aria-label={tr("manga.prevPage")}
            onClick={() => (pageIndex > 0 ? goPage(pageIndex - 1) : goChapter(prevChapter))}
          />
          <Button
            className="manga-page-zone is-right"
            aria-label={tr("manga.nextPage")}
            onClick={() =>
              pageIndex < images.length - 1 ? goPage(pageIndex + 1) : goChapter(nextChapter)}
          />
          <div className="manga-page-bar">
            <Button
              className="manga-text-btn"
              disabled={!prevChapter}
              onClick={() => goChapter(prevChapter)}
            >
              {tr("manga.prevChapter")}
            </Button>
            <span>{pageIndex + 1} / {images.length}</span>
            <Button
              className="manga-text-btn"
              disabled={!nextChapter}
              onClick={() => goChapter(nextChapter)}
            >
              {tr("manga.nextChapter")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ReaderImage({
  url, pluginId, eager, page = false,
}: {
  url: string;
  pluginId: string;
  eager: boolean;
  page?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Button
        className="manga-image-failed"
        onClick={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
      >
        {tr("manga.imageFailed")}
      </Button>
    );
  }
  return (
    <img
      key={attempt}
      className={page ? "manga-page-img" : "manga-reader-img"}
      src={cover(url, 0, pluginId)}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}
