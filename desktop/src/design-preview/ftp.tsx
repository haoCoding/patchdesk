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
import { Icon, type IconName } from "../components/ui/icon";
import { MenuItem } from "../components/ui/Menu";
import "../index.css";
import "../interaction-refinements.css";
import "../appearance.css";
import "../shell.css";

// FTP 双栏文件管理设计稿：只用真实 ui/ 组件拼静态画面，数据全是示例，不调用后端。
// 主机一律用 *.example，公开仓库不出现任何真实地址。

const SERVERS = [
  { name: "生产A", protocol: "SFTP", host: "sftp-a.example", port: 22, user: "deploy", root: "/patch" },
  { name: "生产B", protocol: "FTPS", host: "ftp-b.example", port: 21, user: "deploy", root: "/patch" },
  { name: "备用C", protocol: "FTP", host: "ftp-c.example", port: 21, user: "deploy", root: "/upload" },
];
type Row = { name: string; dir?: boolean; size?: string; time: string };
const LOCAL: Row[] = [
  { name: "旧版本", dir: true, time: "2026-12-20 10:02" },
  { name: "7691_采购订单关闭校验_20261227.zip", size: "3.2 MB", time: "2026-12-27 16:40" },
  { name: "7702_收款单拆行修复_20261227.zip", size: "18.6 MB", time: "2026-12-27 17:05" },
  { name: "7710_库存台账性能_20261229.zip", size: "812 KB", time: "2026-12-29 09:30" },
  { name: "上线说明.docx", size: "36 KB", time: "2026-12-29 09:41" },
];
const REMOTE: Row[] = [
  { name: "1228", dir: true, time: "2026-12-28 18:12" },
  { name: "1229", dir: true, time: "2026-12-29 11:03" },
  { name: "7650_凭证导出修复_20261226.zip", size: "2.4 MB", time: "2026-12-26 15:20" },
];

const SCENES = [
  ["browse", "FTP · 双栏浏览（左栏选中两项）"],
  ["drag", "FTP · 从左栏拖到右栏（上传）"],
  ["queue", "FTP · 传输中（含文件夹）"],
  ["ctxLocal", "FTP · 本地栏右键菜单"],
  ["ctxRemote", "FTP · 远程栏右键菜单"],
  ["conflict", "同名文件（设置为「询问」时）"],
  ["mkdir", "远程新建文件夹 / 改名（弹窗）"],
  ["delete", "远程删除（二次确认）"],
  ["untrusted", "FTP · 连不上 / 指纹没确认"],
  ["empty", "FTP · 还没有 FTP 环境"],
  ["settings", "设置 · FTP（含同名文件处理方式）"],
  ["edit", "添加 / 编辑 FTP（弹窗）"],
] as const;
type Scene = (typeof SCENES)[number][0];

function Head({ active = 0, children }: { active?: number; children?: ReactNode }) {
  return <>
    <div className="flex items-center justify-between gap-3"><h1>FTP</h1>
      <Button variant="ghost" size="sm"><Icon name="settings" size={14} />管理 FTP</Button></div>
    <nav className="shell-sections" aria-label="FTP 环境">
      {SERVERS.map((s, i) => <button key={s.name} aria-current={i === active ? "location" : undefined}>{s.name}</button>)}
    </nav>
    {children}
  </>;
}

function Bar({ path, remote }: { path: string; remote?: boolean }) {
  return <div className="flex items-center gap-1 border-b px-2 py-1.5">
    <Button variant="ghost" size="icon" aria-label="上级目录"><Icon name="arrowUp" size={16} /></Button>
    <Input className="h-8 flex-1 font-mono text-xs" defaultValue={path} aria-label="路径" />
    <Button variant="ghost" size="icon" aria-label="刷新"><Icon name="refresh" size={16} /></Button>
    {remote && <>
      <Button variant="ghost" size="icon" aria-label="新建文件夹"><Icon name="plus" size={16} /></Button>
      <Button variant="ghost" size="sm">改名</Button>
      <Button variant="ghost" size="icon" aria-label="删除"><Icon name="trash" size={16} /></Button>
    </>}
  </div>;
}

function List({ rows, picked = [], drop }: { rows: Row[]; picked?: string[]; drop?: string }) {
  return <div className="relative min-h-[300px] text-sm" style={drop ? { outline: "2px dashed hsl(var(--primary))", outlineOffset: -4 } : undefined}>
    <div className="grid grid-cols-[1fr_80px_120px] gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground"><span>名称</span><span className="text-right">大小</span><span>修改时间</span></div>
    <div className="grid grid-cols-[1fr_80px_120px] gap-2 px-3 py-1.5 text-muted-foreground"><span className="inline-flex items-center gap-2"><Icon name="folder" size={16} />..</span></div>
    {rows.map((r) => <div key={r.name} className={`grid grid-cols-[1fr_80px_120px] items-center gap-2 px-3 py-1.5 ${picked.includes(r.name) ? "bg-primary/10" : ""}`}>
      <span className="inline-flex min-w-0 items-center gap-2"><Icon name={(r.dir ? "folder" : "file") as IconName} size={16} className={r.dir ? "text-primary" : "text-muted-foreground"} />
        <span className="truncate">{r.name}</span></span>
      <span className="text-right text-xs text-muted-foreground">{r.size ?? ""}</span>
      <span className="text-xs text-muted-foreground">{r.time}</span>
    </div>)}
    {drop && <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-primary px-3 py-1 text-xs text-primary-foreground shadow">{drop}</div>}
  </div>;
}

// 右键菜单：在选中项上右键就对选中项操作，在空白处右键只剩刷新/新建。本地删除进回收站，误删还能找回。
function Ctx({ remote, at }: { remote?: boolean; at: { left: number; top: number } }) {
  return <div role="menu" className="ui-surface absolute z-20 w-56 rounded-lg border border-border bg-card p-1 shadow-lg" style={at}>
    {remote
      ? <MenuItem icon="download" label="下载到本地栏目录" hint="2 项" onClick={() => {}} />
      : <MenuItem icon="upload" label="上传到远程栏目录" hint="2 项" onClick={() => {}} />}
    <MenuItem icon="refresh" label="刷新" hint="F5" onClick={() => {}} />
    {remote && <MenuItem icon="plus" label="新建文件夹" onClick={() => {}} />}
    <div className="my-1 border-t" />
    <MenuItem icon="pencil" label="重命名" hint="F2" disabled onClick={() => {}} />
    <MenuItem icon="trash" label={remote ? "删除" : "删除（移到回收站）"} hint="Del" onClick={() => {}} />
    <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-muted-foreground">选中多项时不能重命名</p>
  </div>;
}

function Panes({ picked, drag, right, ctx }: { picked?: string[]; drag?: boolean; right?: ReactNode; ctx?: "local" | "remote" }) {
  return <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
    <Card className="shell-group relative" style={{ padding: 0, overflow: "visible" }}>
      <div className="px-3 pt-2 text-xs text-muted-foreground">本地</div>
      <Bar path="D:\补丁\2026-12" />
      <List rows={LOCAL} picked={picked} />
      {ctx === "local" && <Ctx at={{ left: 220, top: 168 }} />}
    </Card>
    <div className="flex flex-col items-center justify-center gap-2">
      <Button size="sm" disabled={!picked?.length}>上传<Icon name="arrowRight" size={14} /></Button>
      <Button size="sm" variant="outline" disabled><Icon name="arrowLeft" size={14} />下载</Button>
    </div>
    <Card className="shell-group relative" style={{ padding: 0, overflow: "visible" }}>
      <div className="flex items-center gap-2 px-3 pt-2 text-xs text-muted-foreground">生产A<Badge variant="secondary">SFTP</Badge>sftp-a.example:22 · deploy</div>
      {right ?? <><Bar path="/patch/2026" remote /><List rows={REMOTE} picked={ctx === "remote" ? [REMOTE[1].name, REMOTE[2].name] : []} drop={drag ? "松开上传 2 项到 /patch/2026" : undefined} /></>}
      {ctx === "remote" && <Ctx remote at={{ left: 160, top: 140 }} />}
    </Card>
  </div>;
}

const QUEUE = [
  { dir: "up", name: "7691_采购订单关闭校验_20261227.zip", to: "/patch/2026", state: "已完成", pct: 100 },
  { dir: "up", name: "旧版本（文件夹，12 个文件）", to: "/patch/2026", state: "5/12 · 41%", pct: 41 },
  { dir: "down", name: "7650_凭证导出修复_20261226.zip", to: "D:\\补丁\\2026-12", state: "等待", pct: 0 },
  { dir: "up", name: "上线说明.docx", to: "/patch/2026", state: "失败：服务器拒绝写入（553）", pct: 0 },
];

function Queue() {
  return <Card className="shell-group">
    <div className="flex items-center justify-between pb-1"><b className="text-sm">传输</b>
      <div className="flex gap-1"><Button size="sm" variant="ghost">清除已完成</Button><Button size="sm" variant="outline">全部取消</Button></div></div>
    {QUEUE.map((q) => <div key={q.name} className="grid grid-cols-[20px_1fr_200px] items-center gap-2 border-t py-1.5 text-xs">
      <Icon name={q.dir === "up" ? "upload" : "download"} size={14} className="text-muted-foreground" />
      <span className="truncate">{q.name}<span className="text-muted-foreground"> → {q.to}</span></span>
      <span className={`flex items-center gap-2 ${q.state.startsWith("失败") ? "text-destructive-ink" : ""}`}>
        {q.pct > 0 && q.pct < 100 && <span className="h-1.5 w-16 overflow-hidden rounded bg-muted"><span className="block h-full bg-primary" style={{ width: `${q.pct}%` }} /></span>}
        <span className="truncate">{q.state}</span></span>
    </div>)}
  </Card>;
}

function Dialog({ title, children, foot, wide }: { title: string; children: ReactNode; foot: ReactNode; wide?: boolean }) {
  return <div className="flex justify-center py-10" style={{ background: "rgb(0 0 0 / .35)", minHeight: "100%" }}>
    <div className={`modal-surface flex flex-col gap-3 rounded-2xl p-5 ${wide ? "w-[min(640px,94vw)]" : "w-[min(420px,92vw)]"}`}>
      <h2 className="text-base font-medium">{title}</h2>{children}
      <div className="flex justify-end gap-2">{foot}</div>
    </div>
  </div>;
}

function Page({ scene }: { scene: Scene }) {
  const wrap = (body: ReactNode) => <section className="shell-page" style={{ maxWidth: 1280 }}>{body}</section>;
  if (scene === "empty") return wrap(<><div className="flex items-center justify-between"><h1>FTP</h1></div>
    <Card className="shell-group"><EmptyState icon="server" className="py-12" description="还没有 FTP 环境。先添加一个 FTP / FTPS / SFTP 服务器。"
      action={<Button><Icon name="plus" size={16} />添加 FTP</Button>} /></Card></>);
  if (scene === "untrusted") return wrap(<Head active={1}><Panes right={<div className="flex min-h-[340px] flex-col justify-center gap-3 p-4">
    <InlineNotice variant="warning">「生产B」服务器指纹还没有确认。到设置 · FTP 里编辑它，点「测试连接」核对指纹后信任。</InlineNotice>
    <InlineNotice variant="error">连不上「备用C」（ftp-c.example:21）：连接超时</InlineNotice>
    <div className="flex justify-center gap-2"><Button variant="outline">重连</Button><Button>去设置</Button></div>
  </div>} /></Head>);
  if (scene === "settings") return wrap(<><h1>设置</h1>
    <nav className="shell-sections"><button>发版环境</button><button aria-current="location">FTP</button><button>常规</button><button>外观</button><button>安装与关于</button></nav>
    <Card className="shell-group">
      {SERVERS.map((s) => <SettingsRow key={s.name} label={<span className="inline-flex items-center gap-2">{s.name}<Badge variant={s.protocol === "FTP" ? "destructive" : "secondary"}>{s.protocol}</Badge></span>}
        sub={`${s.host}:${s.port} · ${s.user} · ${s.root} · ${s.protocol === "FTP" ? "明文传输，账号密码可能被截获" : "服务器指纹已确认"}`}
        control={<div className="flex gap-1"><Button size="sm" variant="outline">编辑</Button><Button size="sm" variant="ghost" aria-label="删除"><Icon name="trash" size={14} /></Button></div>} />)}
      <SettingsRow label="同名文件" sub="上传或下载时目标位置已有同名文件" control={<SettingsChoice label="同名文件" value="ask" onChange={() => {}}
        options={[{ value: "ask", label: "询问" }, { value: "overwrite", label: "覆盖" }, { value: "skip", label: "跳过" }]} />} />
      <SettingsRow label="" last control={<Button size="sm"><Icon name="plus" size={14} />添加 FTP</Button>} />
    </Card></>);
  return wrap(<Head><Panes picked={["browse", "drag", "ctxLocal"].includes(scene) ? [LOCAL[1].name, LOCAL[2].name] : []} drag={scene === "drag"}
    ctx={scene === "ctxLocal" ? "local" : scene === "ctxRemote" ? "remote" : undefined} />
    {scene === "queue" && <Queue />}</Head>);
}

function Overlay({ scene }: { scene: Scene }) {
  if (scene === "conflict") return <Dialog wide title="目标位置已有同名文件" foot={<><Button variant="ghost">全部跳过</Button><Button variant="ghost">全部覆盖</Button>
    <Button variant="outline">取消</Button><Button>按选择继续</Button></>}>
    <p className="text-sm text-muted-foreground">上传到生产A /patch/2026；默认跳过。不想每次都问，可在设置 · FTP 里改成一律覆盖或跳过。</p>
    {[["7691_采购订单关闭校验_20261227.zip", "已有 3.1 MB · 2026-12-28 09:12，本次 3.2 MB"], ["旧版本/说明.txt", "已有 2 KB · 2026-12-20 10:02，本次 2 KB"]].map(([f, s], i) =>
      <SettingsRow key={f} last={i === 1} label={<span className="font-mono text-xs">{f}</span>} sub={s}
        control={<SettingsChoice label="处理方式" value="skip" onChange={() => {}} options={[{ value: "skip", label: "跳过" }, { value: "overwrite", label: "覆盖" }]} />} />)}
  </Dialog>;
  if (scene === "mkdir") return <Dialog title="新建文件夹" foot={<><Button variant="outline">取消</Button><Button>确定</Button></>}>
    <label className="flex flex-col gap-1 text-sm">在 /patch/2026 下新建<Input defaultValue="1230" /></label>
    <p className="text-xs text-muted-foreground">改名用同一个弹窗，标题换成「改名」，输入框预填原名。</p>
  </Dialog>;
  if (scene === "delete") return <Dialog title="删除 FTP 上的 2 项？" foot={<><Button variant="outline">取消</Button><Button variant="destructive">删除</Button></>}>
    <p className="text-sm text-muted-foreground">生产A /patch/2026 下的：</p>
    <p className="font-mono text-xs">1228/（文件夹，连同里面 7 个文件）<br />7650_凭证导出修复_20261226.zip</p>
    <p className="text-xs text-destructive-ink">服务器上删除后不能恢复。</p>
  </Dialog>;
  if (scene === "edit") return <Dialog title="编辑 FTP" foot={<><Button variant="ghost">测试连接</Button><Button variant="outline">取消</Button><Button>保存</Button></>}>
    {[["名称", "生产A"], ["主机", "sftp-a.example"], ["用户名", "deploy"], ["密码", ""], ["默认目录", "/patch"]].map(([l, v]) =>
      <label key={l} className="flex flex-col gap-1 text-sm">{l}<Input defaultValue={v} type={l === "密码" ? "password" : "text"} />
        {l === "默认目录" && <span className="text-xs text-muted-foreground">打开这个 FTP 时右栏先进入的目录</span>}</label>)}
    <p className="text-xs text-muted-foreground">协议、端口、文件名编码、指纹确认与现在一样。</p>
  </Dialog>;
  return null;
}

function App() {
  const query = new URLSearchParams(location.search);
  const [scene, setScene] = useState<Scene>(() => (query.get("scene") as Scene | null) ?? "browse");
  const [dark, setDark] = useState(query.has("dark"));
  document.documentElement.classList.toggle("dark", dark);
  const overlay = ["conflict", "mkdir", "delete", "edit"].includes(scene);
  return <div className="bg-background text-foreground" style={{ minHeight: "100vh" }}>
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm"><b>补丁发版台 · FTP 设计稿</b>
      <select aria-label="画面" value={scene} onChange={(e) => setScene(e.target.value as Scene)} className="rounded-md border bg-transparent px-2 py-1">
        {SCENES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <Button size="sm" variant="ghost" onClick={() => setDark(!dark)}>{dark ? "浅色" : "深色"}</Button>
      <span className="text-xs text-muted-foreground">示例数据</span></div>
    {overlay ? <Overlay scene={scene} /> : <Page scene={scene} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
