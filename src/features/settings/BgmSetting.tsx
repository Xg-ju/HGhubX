/* 设置「背景音乐」：外观组内，开关/选曲/导入/音量，默认关。 */
import { useEffect, useRef, useState } from "react";
import { useToast } from "../../shared/model/store";
import { N_, tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { Toggle } from "../../shared/ui/ui";
import { IHeadphones } from "../../shared/ui/icons";
import {
  clearBgmCustom,
  importBgmCustom,
  setBgmOn,
  setBgmTrack,
  retryBgm,
  setBgmVolume,
  useBgm,
  useBgmPlayError,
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
  const playError = useBgmPlayError();
  const fileRef = useRef<HTMLInputElement>(null);
  const [volume, setVolume] = useState(bgm.volume);
  const volumeDragging = useRef(false);
  useEffect(() => { if (!volumeDragging.current) setVolume(bgm.volume); }, [bgm.volume]);

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    if (!(await importBgmCustom(file))) {
      toast(tr("settings.bgm.importFailed"), "info");
    }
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
              disabled={track.id === "custom" && !bgm.customName}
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
          {bgm.customName && (
            <Button
              type="button"
              className="ios-button-secondary pressable"
              data-bgm-clear=""
              onClick={() => clearBgmCustom()}
            >
              {tr("settings.bgm.clearCustom")}
            </Button>
          )}
        </div>
        {bgm.customName && (
          <div className="w-full text-[12px] text-mut truncate">{bgm.customName}</div>
        )}
        {bgm.on && playError && (
          <button
            type="button"
            data-bgm-retry=""
            onClick={() => retryBgm()}
            className="w-full text-left text-[13px] text-primary pressable"
          >
            {playError === "blocked" ? tr("settings.bgm.tapToPlay") : tr("settings.bgm.playFailed")}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac"
          className="hidden"
          onChange={(e) => { void onPick(e.target.files?.[0]); e.target.value = ""; }}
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
