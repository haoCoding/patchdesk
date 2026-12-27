import { useState } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Icon } from "../ui/icon";
import { EmptyState } from "../ui/EmptyState";
import { RecentGroup } from "./RecentGroup";
import { RestartDialog } from "./RestartDialog";
import { RECENT_KEY, useReleaseEnvs } from "../../hooks/useRelease";

/** 最近发版：所有环境按环境分组、只读，点单号展开；右上角可重启测试环境。 */
export function RecentTab({ onNavigate }: { onNavigate: (tab: string, anchor?: string) => void }) {
  const [restarting, setRestarting] = useState(false);
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey: RECENT_KEY }) > 0;
  const envs = useReleaseEnvs().data?.envs ?? [];
  const settings = () => onNavigate("settings", "release-envs");
  return <section className="shell-page" style={{ maxWidth: 960 }}>
    <div className="flex items-center justify-between gap-3">
      <div><h1>最近发版</h1><p className="text-xs text-muted-foreground">我在各环境提交的最近 10 张发版单</p></div>
      {envs.length > 0 && <div className="flex gap-2">
        <Button variant="outline" onClick={() => setRestarting(true)}><Icon name="power" size={16} />重启测试环境…</Button>
        <Button variant="ghost" disabled={fetching} onClick={() => void qc.refetchQueries({ queryKey: RECENT_KEY })}>
          <Icon name="refresh" size={16} className={fetching ? "animate-spin" : undefined} />刷新</Button>
      </div>}
    </div>
    {envs.length === 0 ? <Card className="shell-group"><EmptyState icon="server" className="py-12" description="还没有发版环境。"
      action={<Button onClick={settings}><Icon name="plus" size={16} />添加发版环境</Button>} /></Card>
      : envs.map((env) => <RecentGroup key={env.id} env={env} onSettings={settings} />)}
    <RestartDialog envs={envs} open={restarting} onClose={() => setRestarting(false)} />
  </section>;
}
