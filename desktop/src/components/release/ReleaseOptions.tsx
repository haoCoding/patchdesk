import { Card } from "../ui/card";
import { SettingsRow } from "../ui/SettingsRow";
import { SettingsChoice } from "../ui/SettingsChoice";
import { ToggleRow } from "../ui/ToggleRow";
import type { ReleaseEnv } from "../../lib/release";

/** 发版说明、发送方式与是否重启。`targets` 是这次实际会发往的环境。 */
export function ReleaseOptions({ memo, serial, restart, targets, skipped, busy, onMemo, onSerial, onRestart }: {
  memo: string;
  serial: boolean;
  restart: boolean;
  targets: ReleaseEnv[];
  skipped: ReleaseEnv[];
  busy: boolean;
  onMemo: (v: string) => void;
  onSerial: (v: boolean) => void;
  onRestart: (v: boolean) => void;
}) {
  const names = (list: ReleaseEnv[]) => list.map((e) => e.name).join("、");
  const sub = `将发往：${names(targets) || "无"}` + (skipped.length ? `（${names(skipped)} 没有补丁行，不发）` : "");
  return <Card className="shell-group">
    <SettingsRow label="发版说明" layout="stack" controlId="release-memo" control={
      <textarea id="release-memo" value={memo} disabled={busy} placeholder="这次发版改了什么" onChange={(e) => onMemo(e.target.value)}
        className="min-h-[56px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm" />} />
    <SettingsRow label="发送方式" sub={sub} control={<SettingsChoice label="发送方式" value={serial ? "serial" : "parallel"} disabled={busy}
      options={[{ value: "parallel", label: "同时发" }, { value: "serial", label: "按顺序发" }]}
      onChange={(v) => onSerial(v === "serial")} />} />
    <ToggleRow label="打完补丁后发版上线并重启测试环境" sub="是否允许由服务端决定，生产环境会拒绝"
      checked={restart} disabled={busy} onChange={onRestart} last />
  </Card>;
}
