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
import { OptionChip } from "../components/ui/OptionChip";
import { Icon } from "../components/ui/icon";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import "../index.css";
import "../interaction-refinements.css";
import "../appearance.css";
import "../shell.css";

// 「正式上传」界面设计稿：只用真实 ui/ 组件拼静态画面，数据全是示例，不调用后端。
// 主机一律用 *.example，公开仓库不出现任何真实地址。

const SERVERS = [
  { name: "正式A", protocol: "SFTP", host: "sftp-a.example", port: 22, user: "deploy", root: "/patch", trusted: true },
  { name: "正式B", protocol: "FTPS", host: "ftp-b.example", port: 21, user: "deploy", root: "/patch", trusted: true },
  { name: "备用C", protocol: "FTP", host: "ftp-c.example", port: 21, user: "deploy", root: "/upload/patch", trusted: false },
];
const FILES = [
  { name: "7691_采购订单关闭校验_20261227.zip", size: "3.2 MB" },
  { name: "7702_收款单拆行修复_20261227.zip", size: "18.6 MB" },
];
const DIR = "2026/1229";

const SCENES = [
  ["empty", "正式上传 · 还没有 FTP 环境"],
  ["ready", "正式上传 · 选好文件和环境"],
  ["confirm", "上传前确认（弹窗）"],
  ["conflict", "发现同名文件（弹窗）"],
  ["uploading", "正式上传 · 上传中"],
  ["done", "正式上传 · 完成（含跳过和失败）"],
  ["servers", "设置 · 正式环境（FTP）"],
  ["edit", "添加 / 编辑 FTP 环境（弹窗）"],
  ["trust", "首次连接确认服务器指纹（弹窗）"],
] as const;
type Scene = (typeof SCENES)[number][0];

function Page({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return <section className="shell-page" style={{ maxWidth: 960 }}>
    <div className="flex items-center justify-between gap-3">
      <div><h1>正式上传</h1><p className="text-xs text-muted-foreground">把补丁包上传到正式环境的 FTP / SFTP 服务器，按「年/月日」归档</p></div>
      <div className="flex gap-2">{actions}</div>
    </div>
    {children}
  </section>;
}

function FilesCard({ progress }: { progress?: Record<string, string> }) {
  return <Card className="shell-group" style={{ padding: 0, overflow: "hidden" }}>
    <Table>
      <colgroup><col /><col style={{ width: 96 }} />{progress && <col style={{ width: 220 }} />}<col style={{ width: 44 }} /></colgroup>
      <TableHeader><TableRow><TableHead>补丁包</TableHead><TableHead>大小</TableHead>{progress && <TableHead>进度</TableHead>}<TableHead /></TableRow></TableHeader>
      <TableBody>{FILES.map((f) => <TableRow key={f.name}>
        <TableCell className="truncate font-mono text-xs">{f.name}</TableCell>
        <TableCell className="text-xs text-muted-foreground">{f.size}</TableCell>
        {progress && <TableCell className="text-xs">{progress[f.name]}</TableCell>}
        <TableCell><Button variant="ghost" size="icon" aria-label="移除" disabled={!!progress}><Icon name="close" size={16} /></Button></TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>;
}

function Targets({ picked, busy }: { picked: string[]; busy?: boolean }) {
  return <Card className="shell-group">
    <SettingsRow label="上传到" sub="默认一个都不勾，防止顺手传错正式环境" layout="stack" control={<div className="flex flex-wrap gap-2">
      {SERVERS.map((s) => <OptionChip key={s.name} on={picked.includes(s.name)} onClick={() => {}}>{s.name} · {s.protocol}</OptionChip>)}
    </div>} />
    <SettingsRow label="目标目录" last sub={busy ? undefined : "按本机日期自动建「年/月日」子目录，没有就创建"}
      control={<div className="flex flex-col items-end gap-0.5 font-mono text-xs">
        {SERVERS.filter((s) => picked.includes(s.name)).map((s) => <span key={s.name}>{s.name}：{s.root}/{DIR}/</span>)}
      </div>} />
  </Card>;
}

function UploadPage({ scene }: { scene: Scene }) {
  if (scene === "empty") return <Page><Card className="shell-group"><EmptyState icon="server" className="py-12"
    description="还没有正式环境。先添加一个 FTP / FTPS / SFTP 服务器：地址、账号和上传根目录。"
    action={<Button><Icon name="plus" size={16} />添加正式环境</Button>} /></Card></Page>;
  const picked = ["正式A", "正式B"];
  if (scene === "uploading") return <Page>
    <FilesCard progress={{ [FILES[0].name]: "正式A 已完成 · 正式B 40%", [FILES[1].name]: "正式A 62%（11.5/18.6 MB）· 正式B 等待" }} />
    <Targets picked={picked} busy />
    <div className="flex justify-end gap-2"><Button variant="outline">取消</Button><Button isLoading loadingText="上传中 1/4"><Icon name="upload" size={16} />上传到 2 个正式环境</Button></div>
  </Page>;
  if (scene === "done") return <Page>
    <InlineNotice variant="warning" className="my-3">上传结束：2 个成功，1 个跳过，1 个失败。「重传失败的」只会重传失败项，已成功和已跳过的不再动。</InlineNotice>
    <Card className="shell-group">
      <SettingsRow label={<span className="inline-flex items-center gap-2"><Icon name="check" size={16} className="text-success-ink" />正式A</span>}
        sub={`/patch/${DIR}/7691_采购订单关闭校验_20261227.zip 已上传 · 7702_收款单拆行修复_20261227.zip 已上传`} />
      <SettingsRow last label={<span className="inline-flex items-center gap-2"><Icon name="alertTriangle" size={16} className="text-destructive-ink" />正式B</span>}
        sub="7691_采购订单关闭校验_20261227.zip 失败：传到 62% 时连接中断，服务器上只留临时文件、不会出现半截补丁 · 7702_收款单拆行修复_20261227.zip 已存在，按你的选择跳过" />
    </Card>
    <div className="flex justify-end gap-2"><Button variant="outline">再传一批</Button><Button>重传失败的（1）</Button></div>
  </Page>;
  return <Page actions={<Button variant="outline"><Icon name="upload" size={16} />选择补丁包…</Button>}>
    <FilesCard />
    <Targets picked={picked} />
    <div className="flex justify-end"><Button><Icon name="upload" size={16} />上传到 2 个正式环境</Button></div>
  </Page>;
}

function Dialog({ title, children, foot, wide }: { title: string; children: ReactNode; foot: ReactNode; wide?: boolean }) {
  return <div className="flex justify-center py-10" style={{ background: "rgb(0 0 0 / .35)", minHeight: "100%" }}>
    <div className={`modal-surface flex flex-col gap-3 rounded-2xl p-5 ${wide ? "w-[min(640px,94vw)]" : "w-[min(480px,92vw)]"}`}>
      <h2 className="text-base font-medium">{title}</h2>{children}
      <div className="flex justify-end gap-2">{foot}</div>
    </div>
  </div>;
}

function ConfirmDialog() {
  return <Dialog title="上传到正式环境？" foot={<><Button variant="outline">取消</Button><Button variant="destructive">确认上传</Button></>}>
    <p className="text-sm text-muted-foreground">共 2 个补丁包，将上传到：</p>
    <div className="flex flex-col gap-1 font-mono text-xs">
      <span>正式A（SFTP sftp-a.example）：/patch/{DIR}/</span>
      <span>正式B（FTPS ftp-b.example）：/patch/{DIR}/</span>
    </div>
    <p className="text-xs text-muted-foreground">上传前会先检查同名文件，有同名时让你逐个选择覆盖或跳过。</p>
  </Dialog>;
}

function ConflictDialog() {
  const [choice, setChoice] = useState<Record<string, string>>({ a: "skip", b: "skip" });
  const rows = [{ k: "a", env: "正式B", file: FILES[1].name, remote: "18.1 MB · 2026-12-29 09:12" }, { k: "b", env: "正式A", file: FILES[0].name, remote: "3.2 MB · 2026-12-29 08:40" }];
  return <Dialog wide title="服务器上已有同名文件" foot={<><Button variant="ghost">全部跳过</Button><Button variant="ghost">全部覆盖</Button>
    <Button variant="outline">取消上传</Button><Button>按选择继续</Button></>}>
    <p className="text-sm text-muted-foreground">逐个选择处理方式；没有同名的文件照常上传。</p>
    {rows.map((r) => <SettingsRow key={r.k} label={<span className="font-mono text-xs">{r.file}</span>} sub={`${r.env} · 服务器上已有：${r.remote}`}
      control={<SettingsChoice label="处理方式" value={choice[r.k]} options={[{ value: "skip", label: "跳过" }, { value: "overwrite", label: "覆盖" }]}
        onChange={(v) => setChoice({ ...choice, [r.k]: v })} />} />)}
  </Dialog>;
}

function ServersPage() {
  return <section className="shell-page" style={{ maxWidth: 960 }}><h1>设置</h1>
    <p className="text-xs text-muted-foreground">「发版环境」下面新增一组「正式环境（FTP）」</p>
    <Card className="shell-group">
      {SERVERS.map((s) => <SettingsRow key={s.name} label={<span className="inline-flex items-center gap-2">{s.name}<Badge variant={s.protocol === "FTP" ? "destructive" : "secondary"}>{s.protocol}</Badge></span>}
        sub={`${s.host}:${s.port} · ${s.user} · ${s.root} · ${s.protocol === "FTP" ? "明文传输，账号密码可能被截获" : "服务器指纹已确认"}`}
        control={<div className="flex gap-1"><Button size="sm" variant="outline">编辑</Button><Button size="sm" variant="ghost" aria-label="删除"><Icon name="trash" size={14} /></Button></div>} />)}
      <SettingsRow label="" last control={<Button size="sm"><Icon name="plus" size={14} />添加正式环境</Button>} />
    </Card>
  </section>;
}

function EditDialog() {
  const [protocol, setProtocol] = useState("SFTP");
  const field = (label: string, value: string, hint?: string, type = "text") => <label className="flex flex-col gap-1 text-sm">{label}
    <Input type={type} defaultValue={value} />{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</label>;
  return <Dialog title="编辑正式环境" foot={<><Button variant="ghost">测试连接</Button><Button variant="outline">取消</Button><Button>保存</Button></>}>
    {field("名称", "正式A")}
    <div className="flex items-center justify-between text-sm">协议<SettingsChoice label="协议" value={protocol} onChange={setProtocol}
      options={[{ value: "FTP", label: "FTP" }, { value: "FTPS", label: "FTPS" }, { value: "SFTP", label: "SFTP" }]} /></div>
    {protocol === "FTP" && <InlineNotice variant="warning">普通 FTP 不加密：账号、密码和补丁包都是明文传输，也无法确认连上的是不是真服务器。服务器支持时请选 FTPS 或 SFTP。</InlineNotice>}
    <div className="grid grid-cols-[1fr_96px] gap-2">{field("主机", "sftp-a.example")}{field("端口", protocol === "SFTP" ? "22" : "21")}</div>
    {field("用户名", "deploy")}
    {field("密码", "", "留空 = 保留已保存的密码；保存后存入系统密钥库", "password")}
    {field("上传根目录", "/patch", `实际上传到「根目录/年/月日」，如 /patch/${DIR}/`)}
    <InlineNotice variant="success">连接正常：已登录，/patch 存在</InlineNotice>
  </Dialog>;
}

function TrustDialog() {
  return <Dialog title="确认服务器指纹" foot={<><Button variant="outline">不信任</Button><Button>信任并继续</Button></>}>
    <p className="text-sm text-muted-foreground">第一次连接「正式A」（sftp-a.example:22）。请向服务器管理员核对指纹，一致再信任：</p>
    <code className="break-all rounded-md bg-muted px-3 py-2 text-xs">SHA256:3q2+7wC0pX9cXkS1yVZb8yQe4m3n0Hk5Ff2a9mJtR1o</code>
    <p className="text-xs text-muted-foreground">信任后记住这个指纹；以后连接时指纹变了会拒绝连接（可能是服务器重装，也可能被冒充），需要到编辑里重新确认。</p>
  </Dialog>;
}

function App() {
  const query = new URLSearchParams(location.search);
  const [scene, setScene] = useState<Scene>(() => (query.get("scene") as Scene | null) ?? "ready");
  const [dark, setDark] = useState(query.has("dark"));
  document.documentElement.classList.toggle("dark", dark);
  return <div className="bg-background text-foreground" style={{ minHeight: "100vh" }}>
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm"><b>补丁发版台 · 正式上传设计稿</b>
      <select aria-label="画面" value={scene} onChange={(e) => setScene(e.target.value as Scene)} className="rounded-md border bg-transparent px-2 py-1">
        {SCENES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <Button size="sm" variant="ghost" onClick={() => setDark(!dark)}>{dark ? "浅色" : "深色"}</Button>
      <span className="text-xs text-muted-foreground">示例数据 · 左侧导航在「最近发版」下面新增「正式上传」</span></div>
    {scene === "confirm" ? <ConfirmDialog /> : scene === "conflict" ? <ConflictDialog /> : scene === "servers" ? <ServersPage />
      : scene === "edit" ? <EditDialog /> : scene === "trust" ? <TrustDialog /> : <UploadPage scene={scene} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
