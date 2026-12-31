/* 设置「主题色」：外观组内色点一行，官方色为默认，点选即全软件强调色跟随。 */
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { ISpark } from "../../shared/ui/icons";
import { ACCENT_PRESETS, setAccentColor, useAccentColorId } from "../../shared/ui/accentColor";

export default function ThemeColorSetting() {
  const current = useAccentColorId();
  return (
    <div className="ios-settings-row flex-wrap">
      <span className="ios-setting-icon"><ISpark size={16} /></span>
      <div className="flex-1 min-w-0">
        <div className="text-[14px] text-on">{tr("settings.themeColor")}</div>
        <div className="text-[12px] text-mut">{tr("settings.themeColorDesc")}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr("settings.themeColor")}>
        <Button
          type="button"
          aria-pressed={current === ""}
          data-theme-color=""
          onClick={() => setAccentColor("")}
          className="ios-filter-pill is-toolbar-action min-h-9 px-3 text-[13px]"
        >
          {tr("settings.themeColor.official")}
        </Button>
        {ACCENT_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            aria-pressed={current === preset.id}
            aria-label={tr(preset.nameKey)}
            title={tr(preset.nameKey)}
            data-theme-color={preset.id}
            onClick={() => setAccentColor(preset.id)}
            className="grid size-9 shrink-0 place-items-center rounded-full pressable"
            style={{
              background: preset.dark,
              boxShadow: current === preset.id
                ? "0 0 0 2px var(--p-s1), 0 0 0 4px var(--p-accent)"
                : "inset 0 0 0 1px rgb(255 255 255 / .18)",
            }}
          >
            {current === preset.id && (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m4.5 12.5 5 5 10-11" />
              </svg>
            )}
          </Button>
        ))}
      </div>
    </div>
  );
}
