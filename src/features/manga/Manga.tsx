/* 漫画：源切换、分类、搜索、书架、详情目录、阅读器。
   数据来自用户导入的 iDuanJu 漫画插件（Rust QuickJS 垫片执行），不内置任何源。 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cover } from "../../shared/api/api";
import { useNavigationActions, useToast } from "../../shared/model/store";
import { Button } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import { ConfirmDialog, DialogHeader, Empty, Img, Sheet, Toggle } from "../../shared/ui/ui";
import {
  IBack, IBook, IClose, IHeart, IHeartF, IHistory, IRefresh, ISearch, ISettings,
} from "../../shared/ui/icons";
import { tr } from "../../shared/i18n";
import {
  importMangaSources, listMangaSources, mangaCategory, mangaDetail, mangaErrorText,
  mangaHome, mangaPages, mangaSearch, removeMangaSource,
  type MangaCategory, type MangaChapter, type MangaDetail, type MangaItem,
  type MangaSourceInfo,
} from "./api";
import {
  isMangaFavorite, markEnteredManga, readMangaFavorites, readMangaHistory,
  readMangaPrefs, readMangaProgressMap, mangaProgressKey, saveMangaProgress,
  writeMangaFavorites, writeMangaPrefs,
  type MangaFavorite, type MangaPrefs, type MangaProgress,
} from "./storage";
import "./manga.css";

const IMPORT_INPUT_KEY = "hghubx_manga_import_input_v1";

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

/* ================= 漫画根页 ================= */

export default function Manga({ active, wide }: { active: boolean; wide: boolean }) {
  const { push } = useNavigationActions();
  const toast = useToast();
  const [prefs, setPrefs] = usePrefs();
  const [sources, setSources] = useState<MangaSourceInfo[] | null>(null);
  const [sourcesErr, setSourcesErr] = useState("");
  const [tab, setTab] = useState<"discover" | "shelf">("discover");
  const [categories, setCategories] = useState<MangaCategory[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [items, setItems] = useState<MangaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState("");
  const [keyword, setKeyword] = useState("");
  const [searching, setSearching] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);
  const loadSeqRef = useRef(0);

  const shown = useMemo(
    () => (sources ? visibleSources(sources, prefs) : []),
    [sources, prefs],
  );
  const activeSource = shown.find((s) => s.id === prefs.activePluginId) ?? shown[0] ?? null;
  const activeId = activeSource?.id ?? "";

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

  /* 无源时回到本页重试一次，避免导入后还要重启。 */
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
        : categoryId
          ? await mangaCategory(activeId, categoryId, 1)
          : await mangaHome(activeId);
      if (loadSeqRef.current !== seq) return;
      setItems(result.items);
      setPage(1);
      setHasMore(result.hasMore);
      if (!searching && !categoryId && result.categories.length > 0) {
        setCategories(result.categories);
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
    setCategoryId("");
    setSearching("");
    setKeyword("");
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
        : await mangaCategory(activeId, categoryId || categories[0]?.id || "", nextPage);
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

  const submitSearch = useCallback(() => {
    setSearching(keyword.trim());
    setTab("discover");
  }, [keyword]);

  return (
    <div className="manga-root">
      <header className="manga-header">
        <div className="manga-header-row">
          <h1 className="manga-title">{tr("nav.manga")}</h1>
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
          <Button
            className="manga-icon-btn"
            aria-label={tr("manga.manageSources")}
            title={tr("manga.manageSources")}
            onClick={() => setManageOpen(true)}
          >
            <ISettings size={20} />
          </Button>
        </div>

        {shown.length > 0 && (
          <div className="manga-chip-row" aria-label={tr("manga.sources")}>
            {shown.map((source) => (
              <Button
                key={source.id}
                className={`manga-chip ${source.id === activeId ? "is-active" : ""}`}
                aria-pressed={source.id === activeId}
                onClick={() => setPrefs({ ...prefs, activePluginId: source.id })}
              >
                {source.name}
                {source.adult && <span className="manga-adult-badge">{tr("manga.adult")}</span>}
              </Button>
            ))}
          </div>
        )}

        {tab === "discover" && activeSource && (
          <form
            className="manga-search"
            onSubmit={(e) => {
              e.preventDefault();
              submitSearch();
            }}
          >
            <ISearch size={17} />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={tr("manga.searchPlaceholder")}
              aria-label={tr("manga.searchPlaceholder")}
              enterKeyHint="search"
            />
            {searching && (
              <Button
                className="manga-search-clear"
                aria-label={tr("common.cancel")}
                onClick={() => {
                  setKeyword("");
                  setSearching("");
                }}
              >
                <IClose size={15} />
              </Button>
            )}
          </form>
        )}

        {tab === "discover" && !searching && categories.length > 0 && (
          <div className="manga-chip-row" aria-label={tr("nav.categories")}>
            <Button
              className={`manga-chip ${categoryId === "" ? "is-active" : ""}`}
              aria-pressed={categoryId === ""}
              onClick={() => setCategoryId("")}
            >
              {tr("manga.all")}
            </Button>
            {categories.map((cat) => (
              <Button
                key={`${cat.group}|${cat.id}`}
                className={`manga-chip ${categoryId === cat.id ? "is-active" : ""}`}
                aria-pressed={categoryId === cat.id}
                onClick={() => setCategoryId(cat.id)}
              >
                {cat.name}
              </Button>
            ))}
          </div>
        )}
      </header>

      <div className="manga-scroll">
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
        ) : items.length === 0 ? (
          <Empty icon={<ISearch size={26} />} title={tr("manga.emptyResult")} />
        ) : (
          <>
            <div className="manga-grid">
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
      </div>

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
    <Button className="manga-card" onClick={onOpen} aria-label={item.title}>
      <span className="manga-card-cover">
        <Img src={item.cover} sourceId={pluginId} alt="" className="manga-card-img" />
      </span>
      <span className="manga-card-title">{item.title}</span>
      {(item.remarks || item.author) && (
        <span className="manga-card-sub">{item.remarks || item.author}</span>
      )}
    </Button>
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
  void wide;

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
        <section>
          <h2 className="manga-section-title">
            <IHistory size={17} /> {tr("manga.history")}
          </h2>
          <div className="manga-grid">
            {history.map((entry) => (
              <Button
                key={`${entry.pluginId}|${entry.mangaId}`}
                className="manga-card"
                aria-label={`${entry.title} ${entry.chapterTitle}`}
                onClick={() => push({
                  kind: "mangaReader",
                  pluginId: entry.pluginId,
                  mangaId: entry.mangaId,
                  mangaTitle: entry.title,
                  cover: entry.cover,
                  chapterId: entry.chapterId,
                  chapterTitle: entry.chapterTitle,
                  chapters: [{ id: entry.chapterId, title: entry.chapterTitle }],
                })}
              >
                <span className="manga-card-cover">
                  <Img src={entry.cover} sourceId={entry.pluginId} alt="" className="manga-card-img" />
                </span>
                <span className="manga-card-title">{entry.title}</span>
                <span className="manga-card-sub">
                  {tr("manga.readTo", entry.chapterTitle)}
                </span>
              </Button>
            ))}
          </div>
        </section>
      )}
      {favorites.length > 0 && (
        <section>
          <h2 className="manga-section-title">
            <IHeartF size={17} /> {tr("common.favorite")}
          </h2>
          <div className="manga-grid">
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

/* ================= 源管理 ================= */

function MangaManageSheet({
  open, onClose, sources, prefs, onPrefs, onChanged,
}: {
  open: boolean;
  onClose: () => void;
  sources: MangaSourceInfo[];
  prefs: MangaPrefs;
  onPrefs: (next: MangaPrefs) => void;
  onChanged: () => void;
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
      if (result.imported.length > 0) onClose();
    } catch (e) {
      setImportErr(mangaErrorText(e));
    } finally {
      setImporting(false);
    }
  }, [importing, input, onChanged, onClose, toast]);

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

  return (
    <Sheet open={open} onClose={onClose} label={tr("manga.manageSources")}>
      <DialogHeader
        leading={(
          <span className="ios-setting-icon" aria-hidden="true"><IBook size={16} /></span>
        )}
        title={tr("manga.manageSources")}
        onClose={onClose}
      />
      <div className="manga-manage">
        <div className="ios-surface rounded-(--r-md) bg-s2 p-3.5 space-y-2.5 manga-import-card">
        <label className="manga-field-label" htmlFor="manga-import-input">
          {tr("manga.importSources")}
        </label>
        <p className="manga-field-hint">{tr("manga.importHint")}</p>
        <textarea
          id="manga-import-input"
          className="manga-import-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={tr("manga.importPlaceholder")}
          rows={3}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {importErr && <p className="manga-error-text">{importErr}</p>}
        <Button
          className="manga-primary-btn"
          disabled={importing || !input.trim()}
          onClick={() => void doImport()}
        >
          {importing ? tr("manga.importing") : tr("common.import")}
        </Button>
        </div>

        <div className="manga-setting-row">
          <span>{tr("manga.showAdult")}</span>
          <Toggle
            on={prefs.showAdult}
            label={tr("manga.showAdult")}
            onChange={(on) => onPrefs({ ...prefs, showAdult: on })}
          />
        </div>

        {sources.length > 0 && (
          <div className="manga-source-list">
            {sources.map((source) => (
              <div key={source.id} className="manga-source-row manga-source-card">
                <div className="manga-source-meta">
                  <span className="manga-source-name">
                    {source.name}
                    {source.adult && (
                      <span className="manga-adult-badge">{tr("manga.adult")}</span>
                    )}
                  </span>
                  <span className="manga-source-sub">
                    {source.version ? `v${source.version}` : ""}
                    {source.description ? ` · ${source.description}` : ""}
                  </span>
                </div>
                <Button
                  className="manga-remove-btn"
                  aria-label={`${tr("common.remove")} ${source.name}`}
                  onClick={() => setConfirmRemove(source)}
                >
                  {tr("common.remove")}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={open && confirmRemove !== null}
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
    </Sheet>
  );
}

/* 设置页入口复用同一源管理页：自带源列表与偏好状态，逻辑与漫画页内入口完全一致。 */
export function MangaSourceManageSheet({
  open, onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [sources, setSources] = useState<MangaSourceInfo[]>([]);
  const refresh = useCallback(() => {
    listMangaSources().then(setSources).catch(() => setSources([]));
  }, []);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);
  return (
    <MangaManageSheet
      open={open}
      onClose={onClose}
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
