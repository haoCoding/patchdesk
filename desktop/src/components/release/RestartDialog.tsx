import { useState } from "react";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/button";
import { OptionChip } from "../ui/OptionChip";
import { toast } from "../ui/toast";
import { releaseErrorText, releaseRestart, type ReleaseEnv } from "../../lib/release";

/**
 * 重启勾选的测试环境。默认一个不勾，免得顺手重启了别人正在用的环境。
 * 是否允许由服务端决定；确认后各环境一起重启，进度看页面顶部的等待横幅。
 */
export function RestartDialog({ envs, open, onClose }: { envs: ReleaseEnv[]; open: boolean; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const close = () => { setPicked([]); onClose(); };
  const restart = async () => {
    setBusy(true);
    try {
      const results = await releaseRestart(envs.filter((e) => picked.includes(e.id)).map((e) => e.id));
      toast(results.map((r) => `【${r.name}】${r.phase === "ok" ? r.msg || "已发出重启命令" : `重启失败：${r.msg}`}`).join("\n"),
        results.every((r) => r.phase === "ok") ? "success" : "error");
      close();
    } catch (e) {
      toast(`重启失败：${releaseErrorText(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return <Modal open={open} onClose={busy ? () => {} : close} ariaLabel="重启测试环境" className="modal-surface rounded-2xl">
    <div className="flex w-[min(480px,92vw)] flex-col gap-3 p-5">
      <h2 className="text-base font-medium">重启测试环境？</h2>
      <p className="text-sm text-muted-foreground">会用服务端配置的脚本停止并重新启动 NC，期间环境不可用；有发版行正在执行时服务端会拒绝。</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="重启哪些环境">
        {envs.map((e) => <OptionChip key={e.id} on={picked.includes(e.id)}
          onClick={() => e.hasSecret && !busy && setPicked(picked.includes(e.id) ? picked.filter((p) => p !== e.id) : [...picked, e.id])}>
          {e.name}{!e.hasSecret && "（没设密钥）"}</OptionChip>)}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={close}>取消</Button>
        <Button variant="destructive" isLoading={busy} loadingText="重启中…" disabled={picked.length === 0} onClick={() => void restart()}>
          重启 {picked.length} 个环境</Button>
      </div>
    </div>
  </Modal>;
}
