import { Card } from "../ui/card";
import { OptionChip } from "../ui/OptionChip";
import { SettingsRow } from "../ui/SettingsRow";
import { PROTOCOL_LABEL, remoteDir, type UploadServer } from "../../lib/upload";

/** 「上传到」勾选正式环境 + 各自的目标目录。默认一个都不勾，防止顺手传错正式环境。 */
export function UploadTargets({ servers, picked, dir, busy, onToggle }: {
  servers: UploadServer[]; picked: string[]; dir: string; busy: boolean; onToggle: (id: string) => void;
}) {
  const chosen = servers.filter((s) => picked.includes(s.id));
  return <Card className="shell-group">
    <SettingsRow label="上传到" sub="默认一个都不勾，防止顺手传错正式环境" layout="stack" control={<div className="flex flex-wrap gap-2">
      {servers.map((s) => <OptionChip key={s.id} on={picked.includes(s.id)} onClick={() => !busy && onToggle(s.id)}>
        {s.name} · {PROTOCOL_LABEL[s.protocol]}</OptionChip>)}
    </div>} />
    <SettingsRow label="目标目录" last sub={busy ? undefined : "按本机日期自动建「年/月日」子目录，没有就创建"}
      control={<div className="flex flex-col items-end gap-0.5 font-mono text-xs">
        {chosen.length === 0 ? <span className="text-muted-foreground">先勾选正式环境</span>
          : chosen.map((s) => <span key={s.id}>{s.name}：{remoteDir(s, dir)}</span>)}
      </div>} />
  </Card>;
}
