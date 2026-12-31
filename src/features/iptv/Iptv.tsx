import { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { IBack, IPlayF, IRefresh, IClose, ITv } from "../../shared/ui/icons";
import { Empty } from "../../shared/ui/ui";
import { useToast } from "../../shared/model/store";

/* 电视直播：用户自导入 m3u，不内置任何源。频道点开用现有 HLS 播放路径
   （iOS 原生 HLS，其余 hls.js，与 VideoSurface 同库）。 */

type Channel = { name: string; group: string; logo?: string; url: string };
type Playlist = { url: string; channels: Channel[] };

const STORAGE_KEY = "hghubx_iptv_playlists_v1";

function loadPlaylists(): Playlist[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Playlist[];
    return Array.isArray(raw) ? raw.filter((p) => p && typeof p.url === "string" && Array.isArray(p.channels)) : [];
  } catch { return []; }
}

function savePlaylists(list: Playlist[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* 存储满时保留内存态 */ }
}

export function parseM3u(text: string): Channel[] {
  const channels: Channel[] = [];
  let pending: Omit<Channel, "url"> | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const name = line.slice(line.lastIndexOf(",") + 1).trim();
      const group = /group-title="([^"]*)"/.exec(line)?.[1]?.trim() || "";
      const logo = /tvg-logo="([^"]*)"/.exec(line)?.[1]?.trim() || undefined;
      pending = { name: name || group, group, logo };
    } else if (!line.startsWith("#") && pending) {
      if (/^https?:\/\//i.test(line)) channels.push({ ...pending, url: line });
      pending = null;
    }
  }
  return channels;
}

async function fetchPlaylist(url: string): Promise<Channel[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const channels = parseM3u(await res.text());
  if (!channels.length) throw new Error("empty");
  return channels;
}

export default function IptvPage({ onBack, wide }: { onBack: () => void; wide?: boolean }) {
  const toast = useToast();
  const [playlists, setPlaylists] = useState<Playlist[]>(loadPlaylists);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState("");
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState<Channel | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const channels = useMemo(() => playlists.flatMap((p) => p.channels), [playlists]);
  const groups = useMemo(() => [...new Set(channels.map((c) => c.group || tr("iptv.ungrouped")))], [channels]);
  const visible = channels.filter((c) =>
    (!group || (c.group || tr("iptv.ungrouped")) === group)
    && (!query.trim() || c.name.toLowerCase().includes(query.trim().toLowerCase())));

  useEffect(() => { savePlaylists(playlists); }, [playlists]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !current) return;
    let hls: { destroy: () => void } | null = null;
    let cancelled = false;
    const fail = () => { if (!cancelled) toast(tr("iptv.playFailed"), "info"); };
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = current.url;
      video.play().catch(fail);
    } else {
      void import("hls.js").then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) { fail(); return; }
        const instance = new Hls();
        hls = instance;
        instance.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) fail(); });
        instance.loadSource(current.url);
        instance.attachMedia(video);
        video.play().catch(() => {});
      }).catch(fail);
    }
    return () => { cancelled = true; hls?.destroy(); video.removeAttribute("src"); video.load(); };
  }, [current, toast]);

  const importUrl = async (url: string) => {
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed) || busy) return;
    setBusy(true);
    try {
      const fetched = await fetchPlaylist(trimmed);
      setPlaylists((prev) => [...prev.filter((p) => p.url !== trimmed), { url: trimmed, channels: fetched }]);
      setInput("");
    } catch {
      toast(tr("iptv.importFailed"), "info");
    } finally { setBusy(false); }
  };

  return (
    <div className="ios-page absolute inset-0 bg-bg flex flex-col">
      <div className="ios-page-heading shrink-0 flex items-center gap-3">
        <Button onClick={onBack} aria-label={tr("common.back")} className="ios-icon-button"><IBack size={20} /></Button>
        <h1 className="ios-page-title text-on">{tr("iptv.title")}</h1>
        <span className="text-[12.5px] font-medium text-mut">{tr("iptv.channels", channels.length)}</span>
      </div>
      <div className={`ios-page-body flex-1 scroll-y pt-2 ${wide ? "pb-8" : "pb-24"}`}>
        {current && (
          <div className="mb-4">
            <video ref={videoRef} controls playsInline autoPlay className="w-full rounded-(--r-md) bg-black" style={{ aspectRatio: "16 / 9" }} />
            <div className="mt-2 text-[15px] font-semibold text-on">{current.name}</div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void importUrl(input); }}
            placeholder={tr("iptv.importPlaceholder")} data-iptv-import=""
            className="flex-1 min-w-0 h-11 rounded-full bg-s2 px-4 text-[14px] text-on outline-none" />
          <Button disabled={busy || !input.trim()} onClick={() => void importUrl(input)}
            className="ios-filter-pill is-toolbar-action shrink-0">
            {busy ? tr("iptv.importing") : tr("iptv.import")}
          </Button>
        </div>
        {playlists.map((p) => (
          <div key={p.url} className="mt-2 flex items-center gap-2 text-[12.5px] text-mut">
            <span className="flex-1 min-w-0 truncate">{p.url}</span>
            <Button aria-label={tr("iptv.refreshPlaylist")} onClick={() => void importUrl(p.url)} className="ios-icon-button shrink-0"><IRefresh size={15} /></Button>
            <Button aria-label={tr("iptv.removePlaylist")} onClick={() => setPlaylists((prev) => prev.filter((x) => x.url !== p.url))} className="ios-icon-button shrink-0"><IClose size={15} /></Button>
          </div>
        ))}
        {channels.length > 0 && (
          <>
            <div className="mt-4 flex gap-2 overflow-x-auto pb-1" style={{ flexWrap: "nowrap" }}>
              {["", ...groups].map((g) => (
                <Button key={g || "__all"} aria-pressed={group === g} onClick={() => setGroup(g)}
                  className={`ios-filter-pill shrink-0 ${group === g ? "is-active" : ""}`}>
                  {g || tr("iptv.allGroups")}
                </Button>
              ))}
            </div>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("iptv.searchChannels")}
              className="mt-2 w-full h-11 rounded-full bg-s2 px-4 text-[14px] text-on outline-none" />
            <div className="mt-3 grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
              {visible.map((c, i) => (
                <Button key={`${c.url}-${i}`} onClick={() => setCurrent(c)} data-iptv-channel=""
                  className={`flex items-center gap-2.5 rounded-(--r-md) px-3.5 py-3 text-left pressable ${current?.url === c.url ? "bg-s3" : "bg-s2"}`}>
                  {c.logo
                    ? <img src={c.logo} alt="" className="w-9 h-9 rounded-lg object-contain shrink-0" loading="lazy" />
                    : <span className="w-9 h-9 rounded-lg bg-s3 flex items-center justify-center shrink-0"><IPlayF size={14} /></span>}
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-[14px] font-medium text-on">{c.name}</span>
                    <span className="block truncate text-[12px] text-mut">{c.group || tr("iptv.ungrouped")}</span>
                  </span>
                </Button>
              ))}
            </div>
          </>
        )}
        {channels.length === 0 && <Empty icon={<ITv size={26} />} title={tr("iptv.empty")} />}
      </div>
    </div>
  );
}
