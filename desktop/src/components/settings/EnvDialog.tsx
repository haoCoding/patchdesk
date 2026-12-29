import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InlineNotice } from "../ui/notice";
import { ENVS_KEY } from "../../hooks/useRelease";
import { releaseEnvSave, releaseEnvTest, releaseErrorText, type ReleaseEnv, type ReleaseEnvInput } from "../../lib/release";

/** 添加 / 编辑环境。密钥留空 = 保留已保存的；保存后存进系统密钥库，不写配置文件。 */
export function EnvDialog({ env, onClose }: { env: ReleaseEnv | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: env?.name ?? "", url: env?.url ?? "", user: env?.user ?? "", secret: "" });
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const input = (): ReleaseEnvInput => ({ id: env?.id ?? null, ...form, secret: form.secret || null });
  const run = async (kind: "test" | "save") => {
    setBusy(kind);
    setResult(null);
    try {
      if (kind === "test") {
        setResult({ ok: true, text: await releaseEnvTest(input()) });
      } else {
        qc.setQueryData(ENVS_KEY, await releaseEnvSave(input()));
        onClose();
      }
    } catch (e) {
      setResult({ ok: false, text: releaseErrorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const field = (key: keyof typeof form, label: string, hint?: string) => <label className="flex flex-col gap-1 text-sm">{label}
    <Input type={key === "secret" ? "password" : "text"} value={form[key]} spellCheck={false} autoComplete="off" disabled={!!busy}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    {hint && <span className="text-xs text-muted-foreground">{hint}</span>}</label>;
  const secretHint = env?.hasSecret ? "留空 = 保留已保存的密钥" : "在 NC 的发版工具里申请";
  // 点遮罩不关：填到一半点偏了会丢掉表单（含密钥），只留「取消」和 Esc
  return <Modal open closeOnOverlay={false} onClose={busy ? () => {} : onClose} ariaLabel={env ? "编辑发版环境" : "添加发版环境"} className="modal-surface rounded-2xl">
    <div className="flex w-[min(480px,92vw)] flex-col gap-3 p-5">
      <h2 className="text-base font-medium">{env ? "编辑发版环境" : "添加发版环境"}</h2>
      {field("name", "名称", "一个环境对应一套 NC 系统，如「测试」")}
      {field("url", "服务地址", "http://主机:端口，带不带 /service/patchtool 都行")}
      {field("user", "NC 用户编码")}
      {field("secret", "个人密钥", `${secretHint}；保存后存入系统密钥库，不写进配置文件`)}
      {result && <InlineNotice variant={result.ok ? "success" : "error"}>{result.text}</InlineNotice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" isLoading={busy === "test"} loadingText="测试中…" disabled={!!busy} onClick={() => void run("test")}>测试连接</Button>
        <Button variant="outline" disabled={!!busy} onClick={onClose}>取消</Button>
        <Button isLoading={busy === "save"} disabled={!!busy} onClick={() => void run("save")}>保存</Button>
      </div>
    </div>
  </Modal>;
}
