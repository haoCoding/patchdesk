import { useState } from "react";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/button";
import { SettingsRow } from "../ui/SettingsRow";
import { SettingsChoice } from "../ui/SettingsChoice";
import { conflictKey, formatSize, type Conflict } from "../../lib/upload";

type Choice = "skip" | "overwrite";

const when = (sec: number | null) => {
  if (sec === null) return "";
  const d = new Date(sec * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return ` · ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** 服务器上已有同名文件：逐个选跳过或覆盖。正式环境，默认全部跳过。 */
export function ConflictDialog({ conflicts, onCancel, onConfirm }: {
  conflicts: Conflict[]; onCancel: () => void; onConfirm: (choices: Record<string, Choice>) => void;
}) {
  const all = (c: Choice) => Object.fromEntries(conflicts.map((x) => [conflictKey(x), c])) as Record<string, Choice>;
  const [choices, setChoices] = useState(() => all("skip"));
  return <Modal open closeOnOverlay={false} onClose={onCancel} ariaLabel="服务器上已有同名文件" className="modal-surface rounded-2xl">
    <div className="flex max-h-[80vh] w-[min(640px,94vw)] flex-col gap-3 p-5">
      <h2 className="text-base font-medium">服务器上已有同名文件</h2>
      <p className="text-sm text-muted-foreground">逐个选择处理方式；没有同名的文件照常上传。</p>
      <div className="overflow-y-auto">
        {conflicts.map((c, i) => <SettingsRow key={conflictKey(c)} last={i === conflicts.length - 1}
          label={<span className="font-mono text-xs">{c.file}</span>} sub={`${c.server} · 服务器上已有：${formatSize(c.size)}${when(c.modified)}`}
          control={<SettingsChoice label="处理方式" value={choices[conflictKey(c)]}
            options={[{ value: "skip", label: "跳过" }, { value: "overwrite", label: "覆盖" }]}
            onChange={(v) => setChoices({ ...choices, [conflictKey(c)]: v as Choice })} />} />)}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setChoices(all("skip"))}>全部跳过</Button>
        <Button variant="ghost" onClick={() => setChoices(all("overwrite"))}>全部覆盖</Button>
        <Button variant="outline" onClick={onCancel}>取消上传</Button>
        <Button onClick={() => onConfirm(choices)}>按选择继续</Button>
      </div>
    </div>
  </Modal>;
}
