import { useState } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { RecentGroup } from "./RecentGroup";
import { RestartDialog } from "./RestartDialog";
import { RECENT_KEY } from "../../hooks/useRelease";
import type { ReleaseEnv } from "../../lib/release";

/** 发版页的「最近发版」页签：所有环境按环境分组、只读，点单号展开；可重启测试环境。 */
export function RecentPanel({ envs, onSettings }: { envs: ReleaseEnv[]; onSettings: () => void }) {
  const [restarting, setRestarting] = useState(false);
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey: RECENT_KEY }) > 0;
  return <>
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">我在各环境提交的最近 10 张发版单</p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setRestarting(true)}><Icon name="power" size={16} />重启测试环境…</Button>
        <Button variant="ghost" disabled={fetching} onClick={() => void qc.refetchQueries({ queryKey: RECENT_KEY })}>
          <Icon name="refresh" size={16} className={fetching ? "animate-spin" : undefined} />刷新</Button>
      </div>
    </div>
    {envs.map((env) => <RecentGroup key={env.id} env={env} onSettings={onSettings} />)}
    <RestartDialog envs={envs} open={restarting} onClose={() => setRestarting(false)} />
  </>;
}
