/* 设置「备份与恢复」：存储组内一处入口，导出/导入两个行，
   照设置页现有 ios-settings-row 样式。 */
import { useRef, useState } from "react";
import { useToast } from "../../shared/model/store";
import { tr } from "../../shared/i18n";
import { Button } from "../../shared/ui/ios/controls";
import { ConfirmDialog } from "../../shared/ui/ui";
import { IChevR, IClipboard, IShare } from "../../shared/ui/icons";
import { applyBackup, exportBackupFile, parseBackup, type BackupFile } from "./backup";

export default function BackupRestore() {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const onExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await exportBackupFile(tr("settings.backup.title"));
      if (result === "failed") toast(tr("settings.backup.exportFailed"), "info");
    } catch {
      toast(tr("settings.backup.exportFailed"), "info");
    } finally {
      setExporting(false);
    }
  };

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setPending(parseBackup(text));
    } catch {
      toast(tr("settings.backup.importInvalid"), "info");
    }
  };

  return (
    <>
      <div className="ios-settings-subhead">
        <span className="ios-setting-icon" aria-hidden="true"><IShare size={16} /></span>
        <span>{tr("settings.backup.title")}</span>
      </div>
      <Button onClick={() => void onExport()} className="ios-settings-row text-left pressable" data-backup-export="">
        <span className="ios-setting-icon"><IShare size={16} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] text-on">{tr("settings.backup.export")}</div>
          <div className="text-[12px] text-mut">{tr("settings.backup.desc")}</div>
        </div>
        <IChevR size={15} className="text-mut" />
      </Button>
      <Button onClick={() => fileRef.current?.click()} className="ios-settings-row text-left pressable" data-backup-import="">
        <span className="ios-setting-icon"><IClipboard size={16} /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[14px] text-on">{tr("settings.backup.import")}</div>
          <div className="text-[12px] text-mut">{tr("settings.backup.desc")}</div>
        </div>
        <IChevR size={15} className="text-mut" />
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => { void onPick(e.target.files?.[0]); e.target.value = ""; }}
      />
      <ConfirmDialog
        open={pending !== null}
        onClose={() => { if (!busy) setPending(null); }}
        title={tr("settings.backup.importConfirmTitle")}
        body={tr("settings.backup.importConfirmBody")}
        confirmLabel={busy ? tr("settings.backup.importing") : tr("settings.backup.importNow")}
        busy={busy}
        onConfirm={async () => {
          if (!pending || busy) return;
          setBusy(true);
          try {
            await applyBackup(pending);
            toast(tr("settings.backup.importDone"), "ok");
            setTimeout(() => window.location.reload(), 600);
          } catch {
            setBusy(false);
            setPending(null);
            toast(tr("settings.backup.importFailed"), "info");
          }
        }}
      />
    </>
  );
}
