import { Card } from "../ui/card";
import { Icon, type IconName } from "../ui/icon";
import { SettingsRow } from "../ui/SettingsRow";
import { resultText, type ServerProgress } from "../../lib/upload";

/** 结束后每台服务器一行：图标取最差的结果，说明里逐个列文件。 */
export function UploadResults({ servers }: { servers: ServerProgress[] }) {
  return <Card className="shell-group" aria-live="polite">
    {servers.map((s, i) => {
      const has = (p: string) => s.items.some((it) => it.phase === p);
      const [icon, tone]: [IconName, string] = has("failed") ? ["alertTriangle", "text-destructive-ink"]
        : has("skipped") || has("cancelled") ? ["alertTriangle", "text-warning-ink"] : ["check", "text-success-ink"];
      return <SettingsRow key={s.serverId} last={i === servers.length - 1}
        sub={<span className="flex flex-col gap-0.5">{s.items.map((it) => <span key={it.path}>{resultText(it)}</span>)}</span>}
        label={<span className="inline-flex items-center gap-2"><Icon name={icon} size={16} className={tone} />{s.name}</span>} />;
    })}
  </Card>;
}
