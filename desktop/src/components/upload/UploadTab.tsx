import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Icon } from "../ui/icon";
import { EmptyState } from "../ui/EmptyState";
import { InlineNotice } from "../ui/notice";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { UploadFilesCard } from "./UploadFilesCard";
import { UploadTargets } from "./UploadTargets";
import { UploadResults } from "./UploadResults";
import { ConflictDialog } from "./ConflictDialog";
import { UPLOAD_TASK_KEY, useUploadServers, useUploadTask } from "../../hooks/useUpload";
import { useZipDrop } from "../../hooks/useZipDrop";
import { newZips, releaseErrorText, releasePickZips } from "../../lib/release";
import {
  countPhases, dateDir, PROTOCOL_LABEL, progressText, remoteDir, retryItems, startItems, taskPaths,
  uploadCancel, uploadCheck, uploadFileSizes, uploadStart, uploadTaskClear,
  type Conflict, type StartItem, type UploadTask,
} from "../../lib/upload";

interface Draft { paths: string[]; picked: string[] }
type Step = { kind: "idle" } | { kind: "confirm"; dir: string } | { kind: "checking" } | { kind: "conflicts"; dir: string; conflicts: Conflict[] };

/**
 * 正式上传页。文件与勾选是本页的草稿；传起来之后以后端任务为准（窗口重建也不丢），
 * 结束后换成结果页，「再传一批」就是新的一批。
 * 顺序：确认 → 查同名 →（有同名时）逐个选跳过或覆盖 → 上传。
 */
export function UploadTab({ onNavigate }: { onNavigate: (tab: string, anchor?: string) => void }) {
  const qc = useQueryClient();
  const { data: cfg, error: cfgError } = useUploadServers();
  const task = useUploadTask();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [error, setError] = useState("");
  const servers = cfg?.servers ?? [];
  const running = !!task && !task.finished;
  const fallback: Draft = task ? { paths: taskPaths(task), picked: task.servers.map((s) => s.serverId) } : { paths: [], picked: [] };
  const d = draft ?? fallback;
  const busy = running || step.kind === "checking";
  const showingResult = !!task?.finished && draft === null;
  const addPaths = (paths: string[]) => setDraft((prev) => {
    const base = prev ?? fallback;
    return { ...base, paths: [...base.paths, ...newZips(base.paths, paths)] };
  });
  const over = useZipDrop(addPaths, !busy && servers.length > 0 && !showingResult);
  const { data: sizes } = useQuery({ queryKey: ["upload-sizes", d.paths], queryFn: () => uploadFileSizes(d.paths), enabled: d.paths.length > 0, retry: false });
  const edit = (patch: Partial<Draft>) => setDraft({ ...d, ...patch });

  const pick = async () => {
    try { addPaths(await releasePickZips()); } catch (e) { setError(releaseErrorText(e)); }
  };
  const start = async (dir: string, items: StartItem[]) => {
    setStep({ kind: "idle" });
    try {
      const started = await uploadStart(dir, items);
      // 后台可能已经推来同一批的进度，初始快照永远最旧，不能覆盖它们
      qc.setQueryData<UploadTask | null>(UPLOAD_TASK_KEY, (old) => (old && old.id >= started.id ? old : started));
      setDraft(null);
    } catch (e) { setError(`上传失败：${releaseErrorText(e)}`); }
  };
  const check = async (dir: string) => {
    setStep({ kind: "checking" });
    setError("");
    try {
      const conflicts = await uploadCheck(dir, d.picked, d.paths);
      if (conflicts.length) setStep({ kind: "conflicts", dir, conflicts });
      else await start(dir, startItems(d.picked, d.paths, [], {}));
    } catch (e) {
      setStep({ kind: "idle" });
      setError(`检查同名文件失败，一个都没传：${releaseErrorText(e)}`);
    }
  };
  const again = async () => {
    try { await uploadTaskClear(); } catch (e) { setError(releaseErrorText(e)); return; }
    qc.setQueryData(UPLOAD_TASK_KEY, null);
    setDraft(null);
  };

  const head = <div className="flex items-center justify-between gap-3">
    <div><h1>正式上传</h1><p className="text-xs text-muted-foreground">把补丁包上传到正式环境的 FTP / SFTP 服务器，按「年/月日」归档</p></div>
    {servers.length > 0 && !showingResult && <Button variant="outline" disabled={busy} onClick={() => void pick()}><Icon name="upload" size={16} />选择补丁包…</Button>}
  </div>;
  if (cfgError) return <section className="shell-page">{head}<InlineNotice variant="error" className="my-3">读取正式环境失败：{releaseErrorText(cfgError)}</InlineNotice></section>;
  if (cfg && servers.length === 0) return <section className="shell-page">{head}
    <Card className="shell-group"><EmptyState icon="server" className="py-12"
      description="还没有正式环境。先添加一个 FTP / FTPS / SFTP 服务器：地址、账号和上传根目录。"
      action={<Button onClick={() => onNavigate("settings", "upload-servers")}><Icon name="plus" size={16} />添加正式环境</Button>} /></Card>
  </section>;

  if (task?.finished && showingResult) {
    const n = countPhases(task);
    const retry = retryItems(task);
    const parts = [[n.ok, "成功"], [n.skipped, "跳过"], [n.failed, "失败"], [n.cancelled, "取消"]].filter(([c]) => c).map(([c, l]) => `${c} 个${l}`);
    return <section className="shell-page" style={{ maxWidth: 960 }}>{head}
      <InlineNotice variant={retry.length || n.skipped ? "warning" : "success"} className="my-3">
        上传结束：{parts.join("，")}。{retry.length > 0 && "「重传失败的」只会重传失败和取消的，已成功和已跳过的不再动。"}
      </InlineNotice>
      <UploadResults servers={task.servers} />
      {error && <InlineNotice variant="error" className="mb-3">{error}</InlineNotice>}
      <div className="flex justify-end gap-2">
        <Button variant={retry.length ? "outline" : "default"} onClick={() => void again()}>再传一批</Button>
        {retry.length > 0 && <Button onClick={() => void start(task.dateDir, retry)}>重传失败的（{retry.length}）</Button>}
      </div>
    </section>;
  }

  const progress = running ? Object.fromEntries(d.paths.map((p) => [p, task.servers.flatMap((s) => s.items
    .filter((i) => i.path === p).map((i) => progressText(s.name, i))).join(" · ")])) : undefined;
  const n = task && countPhases(task);
  const total = task ? task.servers.reduce((sum, s) => sum + s.items.length, 0) : 0;
  const done = n ? total - n.waiting - n.uploading : 0;
  const chosen = servers.filter((s) => d.picked.includes(s.id));
  const dir = step.kind === "confirm" || step.kind === "conflicts" ? step.dir : running ? task.dateDir : dateDir();
  return <section className="shell-page" style={{ maxWidth: 960 }}>{head}
    <UploadFilesCard paths={d.paths} sizes={sizes} progress={progress} over={over} busy={busy}
      onRemove={(p) => edit({ paths: d.paths.filter((x) => x !== p) })} />
    <UploadTargets servers={servers} picked={d.picked} dir={dir} busy={busy}
      onToggle={(id) => edit({ picked: d.picked.includes(id) ? d.picked.filter((x) => x !== id) : [...d.picked, id] })} />
    {error && <InlineNotice variant="error" className="mb-3">{error}</InlineNotice>}
    <div className="flex justify-end gap-2">
      {running && <Button variant="outline" disabled={task.cancelled} onClick={() => void uploadCancel()}>取消</Button>}
      <Button isLoading={busy} disabled={!d.paths.length || !chosen.length}
        loadingText={running ? `上传中 ${done}/${total}` : "正在检查同名文件…"}
        onClick={() => setStep({ kind: "confirm", dir: dateDir() })}>
        <Icon name="upload" size={16} />上传到 {chosen.length || ""} 个正式环境</Button>
    </div>
    <ConfirmDialog open={step.kind === "confirm"} title="上传到正式环境？" variant="destructive" confirmLabel="确认上传"
      description={<span className="flex flex-col gap-1">
        <span>共 {d.paths.length} 个补丁包，将上传到：</span>
        {chosen.map((s) => <span key={s.id} className="font-mono text-xs">{s.name}（{PROTOCOL_LABEL[s.protocol]} {s.host}）：{remoteDir(s, dir)}</span>)}
        <span className="text-xs">上传前会先检查同名文件，有同名时让你逐个选择覆盖或跳过。</span>
      </span>}
      onCancel={() => setStep({ kind: "idle" })} onConfirm={() => void check(dir)} />
    {step.kind === "conflicts" && <ConflictDialog conflicts={step.conflicts} onCancel={() => setStep({ kind: "idle" })}
      onConfirm={(choices) => void start(step.dir, startItems(d.picked, d.paths, step.conflicts, choices))} />}
  </section>;
}
