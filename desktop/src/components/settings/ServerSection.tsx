import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "../ui/card";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { SettingsRow } from "../ui/SettingsRow";
import { SettingsChoice } from "../ui/SettingsChoice";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { toast } from "../ui/toast";
import { ServerDialog } from "./ServerDialog";
import { SERVERS_KEY, useUploadServers } from "../../hooks/useUpload";
import { releaseErrorText } from "../../lib/release";
import { PROTOCOL_LABEL, ftpPolicySet, uploadServerDelete, type ConflictPolicy, type UploadServer } from "../../lib/upload";

function status(s: UploadServer): string {
  if (!s.hasPassword) return "还没有保存密码";
  if (s.protocol === "ftp") return "明文传输，账号密码可能被截获";
  return s.fingerprint ? "服务器指纹已确认" : "服务器指纹还没确认，到编辑里点「测试连接」";
}

/** 设置页「FTP」：FTP / FTPS / SFTP 服务器列表 + 添加 / 编辑 / 删除，以及同名文件怎么处理。 */
export function ServerSection() {
  const qc = useQueryClient();
  const { data, error } = useUploadServers();
  const [editing, setEditing] = useState<UploadServer | "new" | null>(null);
  const [removing, setRemoving] = useState<UploadServer | null>(null);
  const remove = async (s: UploadServer) => {
    try { qc.setQueryData(SERVERS_KEY, await uploadServerDelete(s.id)); } catch (e) { toast(`删除失败：${releaseErrorText(e)}`, "error"); }
    setRemoving(null);
  };
  const setPolicy = async (policy: ConflictPolicy) => {
    try { qc.setQueryData(SERVERS_KEY, await ftpPolicySet(policy)); } catch (e) { toast(`保存失败：${releaseErrorText(e)}`, "error"); }
  };
  const servers = data?.servers ?? [];
  return <Card className="shell-group">
    {error && <SettingsRow label="读取 FTP 配置失败" sub={releaseErrorText(error)} />}
    {servers.map((s) => <SettingsRow key={s.id}
      label={<span className="inline-flex items-center gap-2">{s.name}
        <Badge variant={s.protocol === "ftp" ? "destructive" : "secondary"}>{PROTOCOL_LABEL[s.protocol]}</Badge></span>}
      sub={`${s.host}:${s.port} · ${s.user} · ${s.root || "/"} · ${status(s)}`}
      control={<div className="flex gap-1">
        <Button size="sm" variant="outline" onClick={() => setEditing(s)}>编辑</Button>
        <Button size="sm" variant="ghost" aria-label={`删除 ${s.name}`} onClick={() => setRemoving(s)}><Icon name="trash" size={14} /></Button>
      </div>} />)}
    {data && <SettingsRow label="同名文件" sub="上传或下载时目标位置已有同名文件" control={<SettingsChoice label="同名文件" value={data.conflict}
      options={[{ value: "ask", label: "询问" }, { value: "overwrite", label: "覆盖" }, { value: "skip", label: "跳过" }]}
      onChange={(v) => void setPolicy(v as ConflictPolicy)} />} />}
    <SettingsRow label={servers.length ? "" : "还没有 FTP 环境"} last
      sub={servers.length ? undefined : "添加后在左侧「FTP」页里浏览远程目录、上传下载"}
      control={<Button size="sm" onClick={() => setEditing("new")}><Icon name="plus" size={14} />添加 FTP</Button>} />
    {editing && <ServerDialog server={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    <ConfirmDialog open={!!removing} title={`删除 FTP 环境「${removing?.name ?? ""}」？`} variant="destructive" confirmLabel="删除"
      description="同时从系统密钥库里删掉它的密码。服务器上的文件不受影响。"
      onCancel={() => setRemoving(null)} onConfirm={() => removing && void remove(removing)} />
  </Card>;
}
