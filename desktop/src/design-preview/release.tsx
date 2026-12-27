import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { InlineNotice } from "../components/ui/notice";
import { EmptyState } from "../components/ui/EmptyState";
import { SettingsRow } from "../components/ui/SettingsRow";
import { SettingsChoice } from "../components/ui/SettingsChoice";
import { ToggleRow } from "../components/ui/ToggleRow";
import { OptionChip } from "../components/ui/OptionChip";
import { Icon } from "../components/ui/icon";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import "../index.css";
import "../interaction-refinements.css";
import "../appearance.css";
import "../shell.css";

// 界面设计稿：只用真实 ui/ 组件与 index.css token 拼静态画面，数据全是示例，不调用后端。
// 环境名用「测试A / 测试B / 预发C」这类通用名，公开仓库不出现任何真实地址。

const ENVS = [
  { name: "测试A", url: "http://test-a.example:8080", user: "zhangsan", secret: true },
  { name: "测试B", url: "http://test-b.example:8080", user: "zhangsan", secret: true },
  { name: "预发C", url: "http://stage-c.example:8080", user: "zhangsan", secret: false },
];
const ROWS = [
  { file: "7691_采购订单关闭校验_20261227.zip", env: "所有环境", q: "7691", tester: "李四", note: "" },
  { file: "7702_收款单拆行修复_20261227.zip", env: "测试B", q: "7702", tester: "王五", note: "只在 B 验证" },
];

const SCENES = [
  ["empty", "发版页 · 还没有环境"],
  ["start", "发版页 · 拖入补丁前"],
  ["ready", "发版页 · 填好待提交"],
  ["sending", "发版页 · 按顺序发送中"],
  ["partial", "发版页 · 部分成功"],
  ["done", "发版页 · 全部成功 + 等待重启"],
  ["recent", "最近发版"],
  ["restart", "重启测试环境（弹窗）"],
  ["envs", "设置 · 发版环境"],
  ["envEdit", "添加 / 编辑环境（弹窗）"],
] as const;
type Scene = (typeof SCENES)[number][0];

function Page({ title, sub, actions, children }: { title: string; sub: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="shell-page" style={{ maxWidth: 960 }}>
    <div className="flex items-center justify-between gap-3">
      <div><h1>{title}</h1><p className="text-xs text-muted-foreground">{sub}</p></div>
      <div className="flex gap-2">{actions}</div>
    </div>
    {children}
  </section>;
}

function EnvSelect({ value }: { value: string }) {
  return <select aria-label="部署到" defaultValue={value} className="h-8 rounded-md border border-input bg-transparent px-2 text-sm">
    {["所有环境", ...ENVS.map((e) => e.name)].map((n) => <option key={n}>{n}</option>)}
  </select>;
}

function RowsCard({ rows, busy }: { rows: typeof ROWS; busy?: boolean }) {
  if (rows.length === 0) return <Card className="shell-group" style={{ borderStyle: "dashed" }}>
    <EmptyState icon="package" className="py-10" description="把补丁 zip 拖到这里，或点右上角「选择补丁包」。包名以「问题清单号_」开头会自动填好清单号。" />
  </Card>;
  return <Card className="shell-group" style={{ padding: 0, overflow: "hidden" }}>
    <Table>
      <colgroup><col /><col style={{ width: 120 }} /><col style={{ width: 96 }} /><col style={{ width: 88 }} /><col style={{ width: 150 }} /><col style={{ width: 44 }} /></colgroup>
      <TableHeader><TableRow><TableHead>补丁包</TableHead><TableHead>部署到</TableHead><TableHead>问题清单号</TableHead><TableHead>测试人</TableHead><TableHead>备注</TableHead><TableHead /></TableRow></TableHeader>
      <TableBody>{rows.map((r) => <TableRow key={r.file}>
        <TableCell className="truncate font-mono text-xs" title={r.file}>{r.file}</TableCell>
        <TableCell><EnvSelect value={r.env} /></TableCell>
        <TableCell><Input defaultValue={r.q} disabled={busy} className="h-8" /></TableCell>
        <TableCell><Input defaultValue={r.tester} disabled={busy} className="h-8" /></TableCell>
        <TableCell><Input defaultValue={r.note} disabled={busy} className="h-8" placeholder="可选" /></TableCell>
        <TableCell><Button variant="ghost" size="icon" aria-label="移除" disabled={busy}><Icon name="close" size={16} /></Button></TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>;
}

function SendOptions({ busy, serial, restart }: { busy?: boolean; serial: boolean; restart: boolean }) {
  return <Card className="shell-group">
    <SettingsRow label="发版说明" layout="stack" control={<textarea disabled={busy} placeholder="这次发版改了什么" defaultValue={serial ? "采购订单关闭校验、收款单拆行修复" : ""}
      className="min-h-[56px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm" />} />
    <SettingsRow label="发送方式" sub="将发往：测试A、测试B（预发C 没有补丁行，不发）" control={<SettingsChoice label="发送方式" value={serial ? "serial" : "parallel"} disabled={busy}
      options={[{ value: "parallel", label: "同时发" }, { value: "serial", label: "按顺序发" }]} onChange={() => {}} />} />
    <ToggleRow label="打完补丁后发版上线并重启测试环境" sub="是否允许由服务端决定，生产环境会拒绝" checked={restart} disabled={busy} onChange={() => {}} last />
  </Card>;
}

type EnvResult = { name: string; state: "wait" | "sending" | "ok" | "bad" | "skip"; text: string };

function Results({ list }: { list: EnvResult[] }) {
  const icon = { wait: "clock", sending: "spinner", ok: "check", bad: "alertTriangle", skip: "minimize" } as const;
  const tone = { wait: "text-muted-foreground", sending: "text-primary animate-spin", ok: "text-success-ink", bad: "text-destructive-ink", skip: "text-muted-foreground" };
  return <Card className="shell-group">
    {list.map((r, i) => <SettingsRow key={r.name} last={i === list.length - 1} label={<span className="inline-flex items-center gap-2"><Icon name={icon[r.state]} size={16} className={tone[r.state]} />{r.name}</span>}
      sub={r.text} />)}
  </Card>;
}

function WaitBanner() {
  return <InlineNotice variant="warning" icon="refresh" className="mb-3">
    <div className="flex items-center justify-between gap-3">
      <span>正在等待测试环境重启：测试A 已重启，用时 1 分 52 秒 · 测试B 已停止，等待启动 0 分 41 秒</span>
      <Button size="sm" variant="outline">停止等待</Button>
    </div>
  </InlineNotice>;
}

function ReleasePage({ scene }: { scene: Scene }) {
  const pick = <Button variant="outline"><Icon name="upload" size={16} />选择补丁包…</Button>;
  if (scene === "empty") return <Page title="发版" sub="把补丁包提交到各测试环境的发版服务">
    <Card className="shell-group"><EmptyState icon="server" className="py-12" description="还没有发版环境。先添加一个环境：服务地址、NC 用户编码和个人密钥。"
      action={<Button><Icon name="plus" size={16} />添加发版环境</Button>} /></Card>
  </Page>;
  const busy = scene === "sending";
  const rows = scene === "start" ? [] : ROWS;
  const results: Partial<Record<Scene, EnvResult[]>> = {
    sending: [
      { name: "测试A", state: "ok", text: "单据 FB2026122701 已审批并上传补丁（2 个包）" },
      { name: "测试B", state: "sending", text: "已提交，等待服务器处理…测试环境会同步部署，可能要几分钟" },
      { name: "预发C", state: "skip", text: "没有选它的补丁行，不发" },
    ],
    partial: [
      { name: "测试A", state: "ok", text: "单据 FB2026122701 已审批并上传补丁（2 个包）" },
      { name: "测试B", state: "bad", text: "提交失败：等待发版服务返回超时。单据可能已建好，请先到「最近发版」查看再决定是否重发" },
    ],
  };
  return <Page title="发版" sub="把补丁包提交到各测试环境的发版服务" actions={pick}>
    {scene === "done" && <WaitBanner />}
    {scene === "done" ? <>
      <InlineNotice variant="success" className="my-3">全部提交成功。重启进度显示在上方，可以关闭窗口，完成后会弹系统通知。</InlineNotice>
      <Results list={[
        { name: "测试A", state: "ok", text: "单据 FB2026122701 已审批并上传补丁" },
        { name: "测试B", state: "ok", text: "单据 FB2026122705 已审批并上传补丁" },
      ]} />
      <div className="flex justify-end gap-2"><Button variant="outline">查看最近发版</Button><Button>再发一批</Button></div>
    </> : <>
      <RowsCard rows={rows} busy={busy} />
      {rows.length > 0 && <SendOptions busy={busy} serial={scene !== "ready"} restart={scene !== "ready"} />}
      {results[scene] && <Results list={results[scene]!} />}
      {scene === "partial" && <InlineNotice variant="warning" className="mb-3">补丁表格已保留：直接再提交会在测试A重复建单。请先把「部署到」改成测试B，或移除已发完的补丁。</InlineNotice>}
      {rows.length > 0 && <div className="flex justify-end gap-2">
        {scene === "partial" && <Button variant="outline">查看最近发版</Button>}
        <Button isLoading={busy} loadingText="按顺序发送中（1/2）"><Icon name="upload" size={16} />提交</Button>
      </div>}
    </>}
  </Page>;
}

function RecentPage() {
  const [open, setOpen] = useState("测试A:FB2026122701");
  const bills: Record<string, { no: string; status: string; tone: "success" | "destructive" | "secondary"; memo: string; time: string }[]> = {
    "测试A": [
      { no: "FB2026122701", status: "已上线", tone: "success", memo: "采购订单关闭校验、收款单拆行修复", time: "12-27 10:42" },
      { no: "FB2026122603", status: "部分失败", tone: "destructive", memo: "库存现存量查询优化", time: "12-26 17:05" },
    ],
    "测试B": [{ no: "FB2026122701", status: "执行中", tone: "secondary", memo: "收款单拆行修复", time: "12-27 10:44" }],
  };
  return <Page title="最近发版" sub="我在各环境提交的最近 10 张发版单" actions={<>
    <Button variant="outline"><Icon name="power" size={16} />重启测试环境…</Button>
    <Button variant="ghost"><Icon name="refresh" size={16} />刷新</Button></>}>
    {ENVS.map((env) => <Card key={env.name} className="shell-group" style={{ padding: 0, overflow: "hidden" }}>
      <div className="flex items-center gap-2 border-b px-4 py-2 text-sm"><b>{env.name}</b><span className="text-xs text-muted-foreground">{env.secret ? "10:45 更新" : ""}</span></div>
      {!env.secret ? <p className="px-4 py-4 text-xs text-muted-foreground">还没有设置个人密钥，到设置 · 发版环境里填写后再查</p>
        : bills[env.name].map((b) => { const key = `${env.name}:${b.no}`; return <div key={key} className="border-b last:border-0">
          <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/50" aria-expanded={open === key} onClick={() => setOpen(open === key ? "" : key)}>
            <Icon name={open === key ? "chevronDown" : "arrowRight"} size={14} /><code className="text-xs">{b.no}</code><Badge variant={b.tone}>{b.status}</Badge>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{b.memo}</span><span className="text-xs text-muted-foreground">{b.time}</span>
          </button>
          {open === key && <div className="px-4 pb-3"><Table>
            <TableHeader><TableRow><TableHead>行号</TableHead><TableHead>补丁包</TableHead><TableHead>问题单号</TableHead><TableHead>测试人</TableHead><TableHead>执行状态</TableHead><TableHead>失败原因</TableHead></TableRow></TableHeader>
            <TableBody>{ROWS.map((r, i) => <TableRow key={r.file}><TableCell>{(i + 1) * 10}</TableCell><TableCell className="font-mono text-xs">{r.file}</TableCell><TableCell>{r.q}</TableCell><TableCell>{r.tester}</TableCell>
              <TableCell><Badge variant="success">已部署</Badge></TableCell><TableCell>—</TableCell></TableRow>)}</TableBody>
          </Table></div>}
        </div>; })}
    </Card>)}
  </Page>;
}

function Dialog({ title, children, foot }: { title: string; children: ReactNode; foot: ReactNode }) {
  return <div className="flex justify-center py-10" style={{ background: "rgb(0 0 0 / .35)", minHeight: "100%" }}>
    <div className="modal-surface flex w-[min(480px,92vw)] flex-col gap-3 rounded-2xl p-5">
      <h2 className="text-base font-medium">{title}</h2>{children}
      <div className="flex justify-end gap-2">{foot}</div>
    </div>
  </div>;
}

function RestartDialog() {
  const [picked, setPicked] = useState(["测试A"]);
  return <Dialog title="重启测试环境？" foot={<><Button variant="outline">取消</Button><Button variant="destructive" disabled={!picked.length}>重启 {picked.length} 个环境</Button></>}>
    <p className="text-sm text-muted-foreground">会用服务端配置的脚本停止并重新启动 NC，期间环境不可用；有发版行正在执行时服务端会拒绝。默认一个都不勾。</p>
    <div className="flex flex-wrap gap-2">{ENVS.map((e) => <OptionChip key={e.name} on={picked.includes(e.name)}
      onClick={() => e.secret && setPicked(picked.includes(e.name) ? picked.filter((p) => p !== e.name) : [...picked, e.name])}>
      {e.name}{!e.secret && "（没设密钥）"}</OptionChip>)}</div>
  </Dialog>;
}

function EnvsPage() {
  return <Page title="设置" sub="发版环境：一个环境对应一套 NC 系统">
    <Card className="shell-group">
      {ENVS.map((e) => <SettingsRow key={e.name} label={e.name} sub={`${e.url} · ${e.user} · ${e.secret ? "密钥已存入系统密钥库" : "还没有设置个人密钥"}`}
        control={<div className="flex gap-1"><Button size="sm" variant="outline">测试连接</Button><Button size="sm" variant="ghost">编辑</Button>
          <Button size="sm" variant="ghost" aria-label="删除"><Icon name="trash" size={14} /></Button></div>} />)}
      <SettingsRow label="" last control={<Button size="sm"><Icon name="plus" size={14} />添加环境</Button>} />
    </Card>
  </Page>;
}

function EnvEditDialog() {
  const field = (label: string, value: string, hint?: string, type = "text") => <label className="flex flex-col gap-1 text-sm">{label}
    <Input type={type} defaultValue={value} />{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</label>;
  return <Dialog title="编辑发版环境" foot={<><Button variant="ghost">测试连接</Button><Button variant="outline">取消</Button><Button>保存</Button></>}>
    {field("名称", "测试A")}
    {field("服务地址", "http://test-a.example:8080", "http://主机:端口，带不带 /service/patchtool 都行")}
    {field("NC 用户编码", "zhangsan")}
    {field("个人密钥", "", "留空 = 保留已保存的密钥；保存后存入系统密钥库，不写进配置文件", "password")}
    <InlineNotice variant="success">连接正常，最近有 2 张发版单</InlineNotice>
  </Dialog>;
}

function App() {
  const query = new URLSearchParams(location.search);
  const [scene, setScene] = useState<Scene>(() => (query.get("scene") as Scene | null) ?? "ready");
  const [dark, setDark] = useState(query.has("dark"));
  document.documentElement.classList.toggle("dark", dark);
  return <div>
    <div className="bg-background text-foreground" style={{ minHeight: "100vh" }}>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm"><b>补丁发版台 · 设计稿</b>
        <select aria-label="画面" value={scene} onChange={(e) => setScene(e.target.value as Scene)} className="rounded-md border bg-transparent px-2 py-1">
          {SCENES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <Button size="sm" variant="ghost" onClick={() => setDark(!dark)}>{dark ? "浅色" : "深色"}</Button>
        <span className="text-xs text-muted-foreground">示例数据 · 侧栏与顶栏沿用壳子，左侧导航新增「发版」「最近发版」两项</span></div>
      {scene === "recent" ? <RecentPage /> : scene === "restart" ? <RestartDialog /> : scene === "envs" ? <EnvsPage />
        : scene === "envEdit" ? <EnvEditDialog /> : <ReleasePage scene={scene} />}
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
