/* 设置「背景音乐」：外观组内，开关/选曲/导入/音量，默认关。 */
import { useEffect, useRef, useState } from "react";
import { useToast } from "../../shared/model/store";
import { registerOverlayBack } from "../../shared/lib/back";
import { N_, tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { Toggle } from "../../shared/ui/ui";
import { IChevronDown, IHeadphones } from "../../shared/ui/icons";
import {
  BGM_CUSTOM_MAX_TRACKS,
  importBgmCustomFiles,
  removeBgmCustomTrack,
  selectBgmCustomTrack,
  setBgmOn,
  setBgmTrack,
  retryBgm,
  setBgmVolume,
  useBgm,
  useBgmCustomTracks,
  useBgmPlayError,
  useBgmStatus,
  type BgmTrack,
} from "../../shared/ui/bgm";

const TRACKS: { id: BgmTrack; labelKey: Parameters<typeof tr>[0] }[] = [
  { id: "piano", labelKey: N_("settings.bgm.piano") },
  { id: "rain", labelKey: N_("settings.bgm.rain") },
  { id: "waves", labelKey: N_("settings.bgm.waves") },
  { id: "custom", labelKey: N_("settings.bgm.custom") },
];

export default function BgmSetting() {
  const toast = useToast();
  const bgm = useBgm();
  const customTracks = useBgmCustomTracks();
  const customTotalMb = customTracks.reduce((sum, t) => sum + t.size, 0) / (1024 * 1024);
  const playError = useBgmPlayError();
  const status = useBgmStatus();
  const fileRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    return registerOverlayBack(() => { setMenuOpen(false); return true; });
  }, [menuOpen]);
  const currentCustom = customTracks.find((t) => t.id === bgm.customId) ?? customTracks[0];
  const [volume, setVolume] = useState(bgm.volume);
  const volumeDragging = useRef(false);
  useEffect(() => { if (!volumeDragging.current) setVolume(bgm.volume); }, [bgm.volume]);
  useEffect(() => { if (customTracks.length === 0) setMenuOpen(false); }, [customTracks.length]);

  const onPick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const { failed } = await importBgmCustomFiles([...files]);
    if (failed > 0) toast(tr("settings.bgm.importFailed"), "info");
  };

  return (
    <>
      <div className="ios-settings-row">
        <span className="ios-setting-icon"><IHeadphones size={16} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] text-on">{tr("settings.bgm")}</div>
          <div className="text-[12px] text-mut">{tr("settings.bgmDesc")}</div>
        </div>
        <Toggle
          desktop
          on={bgm.on}
          onChange={(on) => { if (!setBgmOn(on)) toast(tr("settings.bgm.importFailed"), "info"); }}
          label={tr("settings.bgm")}
        />
      </div>
      <div className="ios-settings-row flex-wrap">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr("settings.bgm.track")}>
          {TRACKS.map((track) => (
            <Button
              key={track.id}
              type="button"
              aria-pressed={bgm.track === track.id}
              disabled={track.id === "custom" && customTracks.length === 0}
              data-bgm-track={track.id}
              onClick={() => setBgmTrack(track.id)}
              className="ios-filter-pill is-toolbar-action min-h-9 px-3 text-[13px]"
            >
              {tr(track.labelKey)}
            </Button>
          ))}
          <Button
            type="button"
            className="ios-button-secondary pressable"
            data-bgm-import=""
            onClick={() => fileRef.current?.click()}
          >
            {tr("settings.bgm.import")}
          </Button>
        </div>
        <div className="relative w-full">
          <Button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-bgm-current-track=""
            onClick={() => {
              if (customTracks.length === 0) { fileRef.current?.click(); return; }
              setMenuOpen((v) => !v);
            }}
            className="w-full flex items-center gap-2 min-h-9 text-left pressable"
          >
            <span className="flex-1 min-w-0 truncate text-[13px] text-on">
              {currentCustom ? currentCustom.name : tr("settings.bgm.noCustom")}
            </span>
            <IChevronDown size={15} aria-hidden="true" />
          </Button>
          {menuOpen && customTracks.length > 0 && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
              <div
                role="menu"
                data-bgm-custom-menu=""
                className="ios-sort-menu"
                style={{ left: 0, right: "auto", top: "calc(100% + 4px)", width: "min(440px, 100%)", padding: 6 }}
              >
                {customTracks.map((track) => {
                  const selected = bgm.track === "custom" && bgm.customId === track.id;
                  return (
                    <div key={track.id} className="flex items-center gap-1">
                      <Button
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        data-bgm-custom-track={track.id}
                        onClick={() => { selectBgmCustomTrack(track.id); setMenuOpen(false); }}
                        className="flex-1 min-w-0"
                      >
                        <span className="flex-1 min-w-0 truncate text-left">{track.name}</span>
                        <span className="text-[11px] opacity-70 shrink-0 tabular-nums">
                          {track.size >= 1024 * 1024
                            ? `${(track.size / (1024 * 1024)).toFixed(1)}MB`
                            : `${Math.max(1, Math.round(track.size / 1024))}KB`}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        aria-label={tr("settings.bgm.deleteTrack")}
                        data-bgm-custom-delete={track.id}
                        onClick={() => { void removeBgmCustomTrack(track.id); }}
                        style={{ width: "auto", padding: "0 10px" }}
                        className="shrink-0"
                      >
                        ×
                      </Button>
                    </div>
                  );
                })}
                <div className="px-2 pt-1.5 pb-1 text-[12px] text-mut">
                  {tr("settings.bgm.trackCount", customTracks.length, BGM_CUSTOM_MAX_TRACKS, customTotalMb.toFixed(1))}
                </div>
              </div>
            </>
          )}
        </div>
        {bgm.on && status === "playing" && (
          <div className="w-full text-[12px] text-mut" data-bgm-status="playing">
            {tr("settings.bgm.playing")}
          </div>
        )}
        {bgm.on && status === "loading" && (
          <div className="w-full text-[12px] text-mut" data-bgm-status="loading">
            {tr("settings.bgm.loading")}
          </div>
        )}
        {bgm.on && playError === "blocked" && (
          <button
            type="button"
            data-bgm-retry=""
            onClick={() => retryBgm()}
            className="w-full text-left text-[13px] text-primary pressable"
          >
            {tr("settings.bgm.tapToPlay")}
          </button>
        )}
        {bgm.on && playError === "failed" && (
          <button
            type="button"
            data-bgm-retry=""
            onClick={() => fileRef.current?.click()}
            className="w-full text-left text-[13px] text-primary pressable"
          >
            {tr("settings.bgm.reimport")}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.aiff,.caf"
          multiple
          className="hidden"
          onChange={(e) => { void onPick(e.target.files); e.target.value = ""; }}
        />
      </div>
      <label className="ios-settings-row">
        <span className="text-[14px] text-on shrink-0">{tr("settings.bgm.volume")}</span>
        <input
          type="range"
          className="hg-range flex-1 min-w-0"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          aria-label={tr("settings.bgm.volume")}
          data-bgm-volume=""
          onPointerDown={() => { volumeDragging.current = true; }}
          onPointerUp={() => { volumeDragging.current = false; }}
          onChange={(e) => { const v = Number(e.target.value); setVolume(v); setBgmVolume(v); }}
        />
        <span className="text-[12px] text-mut shrink-0 tabular-nums">{Math.round(volume * 100)}%</span>
      </label>
    </>
  );
}
