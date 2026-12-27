import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "../ui/card";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { SettingsRow } from "../ui/SettingsRow";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { toast } from "../ui/toast";
import { EnvDialog } from "./EnvDialog";
import { ENVS_KEY, useReleaseEnvs } from "../../hooks/useRelease";
import { releaseEnvDelete, releaseErrorText, type ReleaseEnv } from "../../lib/release";

/** 设置页「发版环境」：列表 + 添加 / 编辑 / 删除。测试连接在编辑弹窗里。 */
export function EnvSection() {
  const qc = useQueryClient();
  const { data, error } = useReleaseEnvs();
  const [editing, setEditing] = useState<ReleaseEnv | "new" | null>(null);
  const [removing, setRemoving] = useState<ReleaseEnv | null>(null);
  const remove = async (env: ReleaseEnv) => {
    try { qc.setQueryData(ENVS_KEY, await releaseEnvDelete(env.id)); } catch (e) { toast(`删除失败：${releaseErrorText(e)}`, "error"); }
    setRemoving(null);
  };
  return <Card className="shell-group">
    {error && <SettingsRow label="读取发版环境失败" sub={releaseErrorText(error)} />}
    {data?.envs.map((env) => <SettingsRow key={env.id} label={env.name}
      sub={`${env.url} · ${env.user} · ${env.hasSecret ? "密钥已存入系统密钥库" : "还没有设置个人密钥"}`}
      control={<div className="flex gap-1">
        <Button size="sm" variant="outline" onClick={() => setEditing(env)}>编辑</Button>
        <Button size="sm" variant="ghost" aria-label={`删除 ${env.name}`} onClick={() => setRemoving(env)}><Icon name="trash" size={14} /></Button>
      </div>} />)}
    <SettingsRow label={data?.envs.length ? "" : "还没有发版环境"} sub={data?.envs.length ? undefined : "每个环境填服务地址、NC 用户编码和个人密钥"} last
      control={<Button size="sm" onClick={() => setEditing("new")}><Icon name="plus" size={14} />添加环境</Button>} />
    {editing && <EnvDialog env={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    <ConfirmDialog open={!!removing} title={`删除环境「${removing?.name ?? ""}」？`} variant="destructive" confirmLabel="删除"
      description="同时从系统密钥库里删掉它的密钥。已经建好的发版单不受影响。"
      onCancel={() => setRemoving(null)} onConfirm={() => removing && void remove(removing)} />
  </Card>;
}
