/* 设置「自定义背景」：外观组内，照季节粒子行与备份行样式。
 * 上传图片后自动开启并套到所有页面（阅读器/播放页除外），
 * 透明度可调，恢复官方一键清掉。默认关。 */
import { useEffect, useRef, useState } from "react";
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
  CUSTOM_CAPSULE_TRANSPARENCY_DEFAULT,
  CUSTOM_CAPSULE_TRANSPARENCY_MAX,
  CUSTOM_CAPSULE_TRANSPARENCY_MIN,
  fileToBackgroundDataUrl,
  setCustomBackgroundTransparency,
  setCustomCardTransparency,
  setCustomCapsuleTransparency,
  setCustomBackgroundImage,
  setCustomBackgroundOn,
  useCustomBackground,
} from "../../shared/ui/customBackground";


/* 滑杆行本地状态：拖动只更新本行显示 + CSS 变量，不触发父级/全页重渲染；
 * 点标签恢复默认。外部值变化（恢复官方等）时同步。 */
function TransparencyRow({ label, value, min, max, defaultValue, dataAttr, onChange }: {
  label: string; value: number; min: number; max: number; defaultValue: number;
  dataAttr: string; onChange: (v: number) => void;
}) {
  const [local, setLocal] = useState(value);
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setLocal(value); }, [value]);
  const apply = (v: number) => { setLocal(v); onChange(v); };
  return (
    <label className="ios-settings-row">
      <button
        type="button"
        className="text-[14px] text-on shrink-0 cursor-pointer"
        {...{ [`${dataAttr}-reset`]: "" }}
        onClick={(e) => { e.preventDefault(); apply(defaultValue); }}
      >{label}</button>
      <input
        type="range"
        className="hg-range flex-1 min-w-0"
        min={min}
        max={max}
        step={0.05}
        value={local}
        aria-label={label}
        {...{ [dataAttr]: "" }}
        onPointerDown={() => { dragging.current = true; }}
        onPointerUp={() => { dragging.current = false; }}
        onChange={(e) => apply(Number(e.target.value))}
      />
      <span className="text-[12px] text-mut shrink-0 tabular-nums">{Math.round(local * 100)}%</span>
    </label>
  );
}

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
        <TransparencyRow
          label={tr("settings.customBackground.transparency")}
          value={bg.transparency}
          min={CUSTOM_BG_TRANSPARENCY_MIN}
          max={CUSTOM_BG_TRANSPARENCY_MAX}
          defaultValue={CUSTOM_BG_TRANSPARENCY_DEFAULT}
          dataAttr="data-custom-bg-transparency"
          onChange={setCustomBackgroundTransparency}
        />
      )}
      <TransparencyRow
        label={tr("settings.customBackground.cardTransparency")}
        value={bg.cardTransparency}
        min={CUSTOM_CARD_TRANSPARENCY_MIN}
        max={CUSTOM_CARD_TRANSPARENCY_MAX}
        defaultValue={CUSTOM_CARD_TRANSPARENCY_DEFAULT}
        dataAttr="data-custom-card-transparency"
        onChange={setCustomCardTransparency}
      />
      <TransparencyRow
        label={tr("settings.customBackground.capsuleTransparency")}
        value={bg.capsuleTransparency}
        min={CUSTOM_CAPSULE_TRANSPARENCY_MIN}
        max={CUSTOM_CAPSULE_TRANSPARENCY_MAX}
        defaultValue={CUSTOM_CAPSULE_TRANSPARENCY_DEFAULT}
        dataAttr="data-custom-capsule-transparency"
        onChange={setCustomCapsuleTransparency}
      />
    </>
  );
}
