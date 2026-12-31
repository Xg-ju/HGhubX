/* 设置「自定义背景」：外观组内，照季节粒子行与备份行样式。
 * 上传图片后自动开启并套到所有页面（阅读器/播放页除外），
 * 透明度可调，恢复官方一键清掉。默认关。 */
import { useRef } from "react";
import { useToast } from "../../shared/model/store";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { Toggle } from "../../shared/ui/ui";
import { ILayers } from "../../shared/ui/icons";
import {
  clearCustomBackground,
  CUSTOM_BG_TRANSPARENCY_DEFAULT,
  CUSTOM_BG_TRANSPARENCY_MAX,
  CUSTOM_BG_TRANSPARENCY_MIN,
  CUSTOM_CARD_TRANSPARENCY_DEFAULT,
  CUSTOM_CARD_TRANSPARENCY_MAX,
  CUSTOM_CARD_TRANSPARENCY_MIN,
  fileToBackgroundDataUrl,
  setCustomBackgroundTransparency,
  setCustomCardTransparency,
  setCustomBackgroundImage,
  setCustomBackgroundOn,
  useCustomBackground,
} from "../../shared/ui/customBackground";

export default function CustomBackgroundSetting() {
  const toast = useToast();
  const bg = useCustomBackground();
  const fileRef = useRef<HTMLInputElement>(null);

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    const url = await fileToBackgroundDataUrl(file);
    if (!url || !setCustomBackgroundImage(url)) {
      toast(tr("settings.customBackground.failed"), "info");
    }
  };

  return (
    <>
      <div className="ios-settings-row">
        <span className="ios-setting-icon"><ILayers size={16} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] text-on">{tr("settings.customBackground")}</div>
          <div className="text-[12px] text-mut">{tr("settings.customBackgroundDesc")}</div>
        </div>
        <Toggle
          desktop
          on={bg.on}
          disabled={!bg.image}
          onChange={(on) => { if (!setCustomBackgroundOn(on)) toast(tr("settings.customBackground.failed"), "info"); }}
          label={tr("settings.customBackground")}
        />
      </div>
      <div className="ios-settings-row flex-wrap">
        {bg.image && (
          <img
            src={bg.image}
            alt=""
            className="h-11 w-16 shrink-0 rounded-[10px] object-cover ring-1 ring-[var(--ios-edge)]"
          />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            className="ios-button-secondary pressable"
            data-custom-bg-upload=""
            onClick={() => fileRef.current?.click()}
          >
            {bg.image ? tr("settings.customBackground.change") : tr("settings.customBackground.upload")}
          </Button>
          {bg.image && (
            <Button
              type="button"
              className="ios-button-secondary pressable"
              data-custom-bg-restore=""
              onClick={() => { if (!clearCustomBackground()) toast(tr("settings.customBackground.failed"), "info"); }}
            >
              {tr("settings.customBackground.restore")}
            </Button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => { void onPick(e.target.files?.[0]); e.target.value = ""; }}
        />
      </div>
      {bg.image && (
        <label className="ios-settings-row">
          <button
            type="button"
            className="text-[14px] text-on shrink-0 cursor-pointer"
            data-custom-bg-transparency-reset=""
            onClick={(e) => { e.preventDefault(); setCustomBackgroundTransparency(CUSTOM_BG_TRANSPARENCY_DEFAULT); }}
          >{tr("settings.customBackground.transparency")}</button>
          <input
            type="range"
            className="hg-range flex-1 min-w-0"
            min={CUSTOM_BG_TRANSPARENCY_MIN}
            max={CUSTOM_BG_TRANSPARENCY_MAX}
            step={0.05}
            value={bg.transparency}
            aria-label={tr("settings.customBackground.transparency")}
            data-custom-bg-transparency=""
            onChange={(e) => setCustomBackgroundTransparency(Number(e.target.value))}
          />
          <span className="text-[12px] text-mut shrink-0 tabular-nums">{Math.round(bg.transparency * 100)}%</span>
        </label>
      )}
      <label className="ios-settings-row">
        <button
          type="button"
          className="text-[14px] text-on shrink-0 cursor-pointer"
          data-custom-card-transparency-reset=""
          onClick={(e) => { e.preventDefault(); setCustomCardTransparency(CUSTOM_CARD_TRANSPARENCY_DEFAULT); }}
        >{tr("settings.customBackground.cardTransparency")}</button>
        <input
          type="range"
          className="hg-range flex-1 min-w-0"
          min={CUSTOM_CARD_TRANSPARENCY_MIN}
          max={CUSTOM_CARD_TRANSPARENCY_MAX}
          step={0.05}
          value={bg.cardTransparency}
          aria-label={tr("settings.customBackground.cardTransparency")}
          data-custom-card-transparency=""
          onChange={(e) => setCustomCardTransparency(Number(e.target.value))}
        />
        <span className="text-[12px] text-mut shrink-0 tabular-nums">{Math.round(bg.cardTransparency * 100)}%</span>
      </label>
    </>
  );
}
