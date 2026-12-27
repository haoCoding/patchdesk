import { Card } from "../ui/card";
import { Icon, type IconName } from "../ui/icon";
import { SettingsRow } from "../ui/SettingsRow";
import { progressText, type EnvPhase, type EnvProgress } from "../../lib/release";

const ICON: Record<EnvPhase, [IconName, string]> = {
  waiting: ["clock", "text-muted-foreground"],
  sending: ["spinner", "animate-spin text-primary"],
  ok: ["check", "text-success-ink"],
  failed: ["alertTriangle", "text-destructive-ink"],
};

/** 每个环境一行的进度 / 结果。 */
export function ReleaseResults({ envs }: { envs: EnvProgress[] }) {
  return <Card className="shell-group" aria-live="polite">
    {envs.map((p, i) => {
      const [icon, tone] = ICON[p.phase];
      return <SettingsRow key={p.envId} last={i === envs.length - 1} sub={progressText(p)}
        label={<span className="inline-flex items-center gap-2"><Icon name={icon} size={16} className={tone} />{p.name}</span>} />;
    })}
  </Card>;
}
