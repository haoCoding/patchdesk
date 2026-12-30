import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Icon } from "../ui/icon";
import { EmptyState } from "../ui/EmptyState";
import { InlineNotice } from "../ui/notice";
import { ReleaseRowsCard } from "./ReleaseRowsCard";
import { ReleaseOptions } from "./ReleaseOptions";
import { ReleaseResults } from "./ReleaseResults";
import { RecentPanel } from "./RecentPanel";
import { ENVS_KEY, TASK_KEY, useReleaseEnvs, useReleaseTask } from "../../hooks/useRelease";
import { useZipDrop } from "../../hooks/useZipDrop";
import {
  addZips, releaseErrorText, releasePickZips, releaseSubmit, releaseTargets, releaseTaskClear,
  type ReleaseRow, type ReleaseTask,
} from "../../lib/release";

interface Draft { rows: ReleaseRow[]; memo: string; restart: boolean; serial: boolean }

/**
 * 发版页。表格是本页的草稿；发出去之后以后端任务为准：发送中与部分成功时草稿从任务恢复
 * （窗口被销毁重建也不丢），全部成功则换成结果页，开始编辑或「再发一批」就是新的一批。
 * 页内两个页签「发版 | 最近发版」由路由的 anchor 决定（`recent`）：切页签不卸载本组件，草稿还在。
 */
export function ReleaseTab({ section, onNavigate }: { section?: string; onNavigate: (tab: string, anchor?: string) => void }) {
  const recent = section === "recent";
  const qc = useQueryClient();
  const { data: cfg, error: cfgError } = useReleaseEnvs();
  const task = useReleaseTask();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const envs = cfg?.envs ?? [];
  const running = !!task && !task.finished;
  const allOk = !!task && task.finished && task.envs.every((e) => e.phase === "ok");
  const busy = running || submitting;
  const fallback: Draft = task && !allOk
    ? { rows: task.rows, memo: task.memo, restart: task.restart, serial: task.serial }
    : { rows: [], memo: "", restart: false, serial: cfg?.serial ?? false };
  const d = draft ?? fallback;
  const edit = (patch: Partial<Draft>) => setDraft((prev) => ({ ...(prev ?? fallback), ...patch }));
  const addPaths = (paths: string[]) => setDraft((prev) => {
    const base = prev ?? fallback;
    return { ...base, rows: addZips(base.rows, paths) };
  });
  const over = useZipDrop(addPaths, !recent && !busy && envs.length > 0);
  const targets = releaseTargets(envs, d.rows);

  const pick = async () => {
    try { addPaths(await releasePickZips()); } catch (e) { setError(releaseErrorText(e)); }
  };
  const submit = async () => {
    setSubmitting(true);
    setError("");
    try {
      const started = await releaseSubmit(d.memo, d.restart, d.serial, d.rows);
      // 后台发送可能已经推来同一批的进度事件，初始快照永远最旧，不能覆盖它们
      qc.setQueryData<ReleaseTask | null>(TASK_KEY, (old) => (old && old.id >= started.id ? old : started));
      setDraft(null);
      // 后端已记住发送方式，下一批要拿到新值
      void qc.invalidateQueries({ queryKey: ENVS_KEY });
    } catch (e) {
      // 后端在发出任何请求之前校验完全部环境、密钥与补丁包，抛错就是一个都没发
      setError(`提交失败：${releaseErrorText(e)}`);
    } finally {
      setSubmitting(false);
    }
  };
  const again = async () => {
    try { await releaseTaskClear(); } catch (e) { setError(releaseErrorText(e)); return; }
    qc.setQueryData(TASK_KEY, null);
    setDraft(null);
  };

  const showRecent = () => onNavigate("release", "recent");
  const head = <>
    <div className="flex items-center justify-between gap-3">
      <div><h1>发版</h1><p className="text-xs text-muted-foreground">把补丁包提交到各测试环境的发版服务</p></div>
      {envs.length > 0 && !recent && <Button variant="outline" disabled={busy} onClick={() => void pick()}><Icon name="upload" size={16} />选择补丁包…</Button>}
    </div>
    {envs.length > 0 && <nav className="shell-sections" aria-label="发版页">
      <button aria-current={recent ? undefined : "location"} onClick={() => onNavigate("release")}>发版</button>
      <button aria-current={recent ? "location" : undefined} onClick={showRecent}>最近发版</button>
    </nav>}
  </>;
  if (cfgError) return <section className="shell-page">{head}<InlineNotice variant="error" className="my-3">读取发版环境失败：{releaseErrorText(cfgError)}</InlineNotice></section>;
  if (cfg && envs.length === 0) return <section className="shell-page">{head}
    <Card className="shell-group"><EmptyState icon="server" className="py-12"
      description="还没有发版环境。先添加一个环境：服务地址、NC 用户编码和个人密钥。"
      action={<Button onClick={() => onNavigate("settings", "release-envs")}><Icon name="plus" size={16} />添加发版环境</Button>} /></Card>
  </section>;

  if (recent) return <section className="shell-page" style={{ maxWidth: 960 }}>{head}
    <RecentPanel envs={envs} onSettings={() => onNavigate("settings", "release-envs")} />
  </section>;

  const done = task?.envs.filter((e) => e.phase === "ok" || e.phase === "failed").length ?? 0;
  const okNames = task?.envs.filter((e) => e.phase === "ok").map((e) => e.name).join("、");
  if (allOk && draft === null) return <section className="shell-page" style={{ maxWidth: 960 }}>{head}
    <InlineNotice variant="success" className="my-3">全部提交成功。如果发出了重启命令，进度显示在页面顶部，可以关闭窗口，完成后会弹系统通知。</InlineNotice>
    <ReleaseResults envs={task.envs} />
    <div className="flex justify-end gap-2">
      <Button variant="outline" onClick={showRecent}>查看最近发版</Button>
      <Button onClick={() => void again()}>再发一批</Button>
    </div>
  </section>;

  return <section className="shell-page" style={{ maxWidth: 960 }}>{head}
    <ReleaseRowsCard envs={envs} rows={d.rows} busy={busy} over={over} onPick={() => void pick()}
      onChange={(i, patch) => edit({ rows: d.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) })}
      onRemove={(i) => edit({ rows: d.rows.filter((_, j) => j !== i) })} />
    {d.rows.length > 0 && <ReleaseOptions memo={d.memo} serial={d.serial} restart={d.restart} busy={busy}
      targets={targets} skipped={envs.filter((e) => !targets.includes(e))}
      onMemo={(memo) => edit({ memo })} onSerial={(serial) => edit({ serial })} onRestart={(restart) => edit({ restart })} />}
    {task && !allOk && <ReleaseResults envs={task.envs} />}
    {task?.finished && !allOk && okNames && <InlineNotice variant="warning" className="mb-3">
      补丁表格已保留：直接再提交会在{okNames}重复建单。请先把「部署到」改成未成功的环境，或移除已发完的补丁。
    </InlineNotice>}
    {error && <InlineNotice variant="error" className="mb-3">{error}</InlineNotice>}
    {d.rows.length > 0 && <div className="flex justify-end gap-2">
      {task?.finished && !allOk && <Button variant="outline" onClick={showRecent}>查看最近发版</Button>}
      <Button isLoading={busy} disabled={targets.length === 0}
        loadingText={running && task ? `${task.serial ? "按顺序" : "同时"}发送中（${done}/${task.envs.length}）` : "正在校验…"}
        onClick={() => void submit()}><Icon name="upload" size={16} />提交</Button>
    </div>}
  </section>;
}
