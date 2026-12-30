import { invoke, listen } from "./tauri";

/**
 * FTP 的类型、命令与纯函数。密码只在保存 / 测试连接时从前端发往后端，后端从不回传。
 * 文件操作只传「目录 + 名字」，路径由后端拼并校验。
 */
export type Protocol = "ftp" | "ftps" | "sftp";
export type NameEncoding = "auto" | "utf8" | "gbk";
export type ConflictPolicy = "ask" | "overwrite" | "skip";

/** 一键上传传到哪里：今天目录（要启用今天目录）/ 默认目录 / 右栏当前目录。 */
export type QuickTarget = "today" | "home" | "current";

export interface UploadServer {
  id: string;
  name: string;
  protocol: Protocol;
  host: string;
  port: number;
  user: string;
  /** 默认目录：以 `/` 开头、不带末尾 `/`；服务器根目录是空串。 */
  root: string;
  /** 本地默认目录，空串 = 用户目录。 */
  localDir: string;
  encoding: NameEncoding;
  /** 上传文件名后缀模板，如 `_张三_YYYY-MM-DD`；空串 = 不改名。 */
  uploadSuffix: string;
  /** 启用今天目录：一键上传传到「默认目录/年-月-日」并显示「今天」按钮。 */
  todayDir: boolean;
  quickTarget: QuickTarget;
  hasPassword: boolean;
  /** 用户确认过的服务器指纹；普通 FTP 没有。 */
  fingerprint: string | null;
}

export interface UploadServers { servers: UploadServer[]; conflict: ConflictPolicy }

/** `id` 为空 = 新增；`password` 为空 = 保留已保存的密码。 */
export interface UploadServerInput extends Omit<UploadServer, "id" | "hasPassword"> {
  id: string | null;
  password: string | null;
}

export type TestResult =
  | { status: "ok"; text: string }
  | { status: "untrusted"; fingerprint: string; changed: boolean };

export interface Entry { name: string; isDir: boolean; size: number; modified: number | null }

/** `path` 是后端规整后的当前目录：之后的操作都用它，不用输入框里的文字。 */
export interface Listing { path: string; parent: string | null; entries: Entry[] }

export interface Pick { name: string; isDir: boolean }
export type Direction = "up" | "down";

export interface Conflict {
  /** 相对目标目录的路径，选了覆盖就原样传回去。 */
  rel: string;
  size: number;
  existingSize: number;
  existingModified: number | null;
}

export type TransferPhase = "waiting" | "running" | "ok" | "failed" | "cancelled";

export interface Transfer {
  id: number;
  serverId: string;
  server: string;
  direction: Direction;
  name: string;
  isDir: boolean;
  toDir: string;
  phase: TransferPhase;
  filesDone: number;
  filesTotal: number;
  skipped: number;
  sent: number;
  total: number;
  msg: string;
}

export const uploadServers = () => invoke<UploadServers>("upload_servers");
export const uploadServerSave = (input: UploadServerInput) => invoke<UploadServers>("upload_server_save", { input });
export const uploadServerDelete = (id: string) => invoke<UploadServers>("upload_server_delete", { id });
export const uploadServerTest = (input: UploadServerInput) => invoke<TestResult>("upload_server_test", { input });
export const ftpPolicySet = (policy: ConflictPolicy) => invoke<UploadServers>("ftp_policy_set", { policy });

export const ftpLocalHome = () => invoke<string>("ftp_local_home");
export const ftpLocalList = (path: string) => invoke<Listing>("ftp_local_list", { path });
export const ftpLocalRename = (dir: string, from: string, to: string) => invoke<void>("ftp_local_rename", { dir, from, to });
export const ftpLocalTrash = (dir: string, names: string[]) => invoke<void>("ftp_local_trash", { dir, names });
export const ftpLocalMkdir = (dir: string, name: string) => invoke<string>("ftp_local_mkdir", { dir, name });
export const ftpLocalOpen = (dir: string, name: string | null) => invoke<void>("ftp_local_open", { dir, name });
export const ftpLocalEnsureDir = (base: string, parts: string[]) => invoke<string>("ftp_local_ensure_dir", { base, parts });

export const ftpList = (serverId: string, path: string) => invoke<Listing>("ftp_list", { serverId, path });
export const ftpMkdir = (serverId: string, dir: string, name: string) => invoke<void>("ftp_mkdir", { serverId, dir, name });
export const ftpEnsureDir = (serverId: string, dir: string) => invoke<void>("ftp_ensure_dir", { serverId, dir });
export const ftpPickFiles = () => invoke<string[]>("ftp_pick_files");
export const ftpPickFolder = () => invoke<string | null>("ftp_pick_folder");
export const ftpRename = (serverId: string, dir: string, from: string, to: string) => invoke<void>("ftp_rename", { serverId, dir, from, to });
export const ftpCount = (serverId: string, dir: string, picks: Pick[]) => invoke<number>("ftp_count", { serverId, dir, picks });
export const ftpDelete = (serverId: string, dir: string, picks: Pick[]) => invoke<void>("ftp_delete", { serverId, dir, picks });

/** `suffix`：渲染好的上传文件名后缀，查同名和入队必须传同一个值。 */
export interface TransferRequest { serverId: string; direction: Direction; fromDir: string; picks: Pick[]; toDir: string; suffix: string }
export const ftpConflicts = (req: TransferRequest) => invoke<Conflict[]>("ftp_conflicts", { req });
export const ftpEnqueue = (req: TransferRequest, overwrite: string[]) => invoke<Transfer[]>("ftp_enqueue", { req, overwrite });
export const ftpTransfers = () => invoke<Transfer[]>("ftp_transfers");
export const ftpCancel = () => invoke<void>("ftp_cancel");
export const ftpClear = () => invoke<void>("ftp_clear");
export const onTransfers = (handler: (t: Transfer[]) => void) => listen<Transfer[]>("ftp:transfers", handler);

export const PROTOCOL_LABEL: Record<Protocol, string> = { ftp: "FTP", ftps: "FTPS", sftp: "SFTP" };
export const DEFAULT_PORT: Record<Protocol, number> = { ftp: 21, ftps: 21, sftp: 22 };
export const remoteHome = (s: { root: string }) => s.root || "/";

/** 今天的目录（一键上传和「今天」按钮用）：默认目录/年-月-日，如 /patch/2026-12-30。按本机日期算。 */
export const datedDir = (s: { root: string }, now = new Date()) => `${s.root}/${todayName(now)}`;

/** 一键上传选了今天目录或默认目录时的目标（当前目录由右栏决定）。 */
export const quickDir = (s: { root: string; todayDir: boolean; quickTarget: string }, now = new Date()) =>
  (s.quickTarget === "today" && s.todayDir ? datedDir(s, now) : remoteHome(s));

/** 今天的目录名：年-月-日。本地栏的「今天」按钮把它交给后端拼到本地默认目录下。 */
export function todayName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 上传文件名后缀：模板里的 YYYY MM DD HH mm ss 换成本机当前时间，如 `_张三_YYYY-MM-DD` → `_张三_2026-12-30`。 */
export function renderSuffix(pattern: string, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const parts: Record<string, string> = {
    YYYY: String(now.getFullYear()), MM: pad(now.getMonth() + 1), DD: pad(now.getDate()),
    HH: pad(now.getHours()), mm: pad(now.getMinutes()), ss: pad(now.getSeconds()),
  };
  return pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => parts[token]);
}

/** 进入子目录。本地栏的空路径是盘符列表，里面的名字（`D:\`）本身就是路径。 */
export function childPath(side: "local" | "remote", dir: string, name: string): string {
  if (side === "local" && !dir) return name;
  const sep = side === "remote" || (dir.startsWith("/") && !dir.includes("\\")) ? "/" : "\\";
  return dir.endsWith(sep) ? dir + name : `${dir}${sep}${name}`;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

export function formatTime(secs: number | null): string {
  if (secs == null) return "";
  const d = new Date(secs * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * 点击选择：普通点击只选这一项，Ctrl 切换这一项，Shift 从锚点选到这一项。
 * `anchor` 是上一次普通点击或 Ctrl 点击的位置。
 */
export function clickSelect(names: string[], selected: string[], index: number, anchor: number | null,
  mods: { ctrl: boolean; shift: boolean }): string[] {
  const name = names[index];
  if (mods.shift && anchor != null) {
    const [a, b] = anchor < index ? [anchor, index] : [index, anchor];
    return names.slice(a, b + 1);
  }
  if (mods.ctrl) return selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name];
  return [name];
}

/** 选中项按列表顺序给出（含是不是文件夹）；已经不在列表里的丢掉。 */
export const picksOf = (entries: Entry[], selected: string[]): Pick[] =>
  entries.filter((e) => selected.includes(e.name)).map((e) => ({ name: e.name, isDir: e.isDir }));

/** 从资源管理器拖进来的路径按所在目录分组：后端只收「目录 + 名字」。 */
export function groupByDir(paths: string[]): { dir: string; names: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const p of paths) {
    const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
    const dir = p.slice(0, i) || p.slice(0, i + 1);
    groups.set(dir, [...(groups.get(dir) ?? []), p.slice(i + 1)]);
  }
  return [...groups].map(([dir, names]) => ({ dir: /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir, names }));
}

/** 传输列表里一项的状态文字。 */
export function transferText(t: Transfer): string {
  switch (t.phase) {
    case "waiting": return "等待";
    case "running": {
      const pct = t.total ? Math.floor((t.sent / t.total) * 100) : 0;
      return t.filesTotal > 1 ? `${t.filesDone}/${t.filesTotal} · ${pct}%` : `${pct}%（${formatSize(t.sent)}/${formatSize(t.total)}）`;
    }
    case "ok": return t.msg || "已完成";
    case "failed": return `失败：${t.msg}`;
    case "cancelled": return t.msg || "已取消";
  }
}

export const isFinished = (t: Transfer) => t.phase !== "waiting" && t.phase !== "running";
