import { invoke, listen } from "./tauri";
import { baseName } from "./release";

/**
 * 正式上传的类型、命令与纯函数。密码只在保存 / 测试连接时从前端发往后端，后端从不回传。
 */
export type Protocol = "ftp" | "ftps" | "sftp";
export type NameEncoding = "auto" | "utf8" | "gbk";

export interface UploadServer {
  id: string;
  name: string;
  protocol: Protocol;
  host: string;
  port: number;
  user: string;
  /** 以 `/` 开头、不带末尾 `/`；服务器根目录是空串。 */
  root: string;
  encoding: NameEncoding;
  hasPassword: boolean;
  /** 用户确认过的服务器指纹；普通 FTP 没有。 */
  fingerprint: string | null;
}

export interface UploadServers { servers: UploadServer[] }

/** `id` 为空 = 新增；`password` 为空 = 保留已保存的密码。 */
export interface UploadServerInput extends Omit<UploadServer, "id" | "hasPassword"> {
  id: string | null;
  password: string | null;
}

export type TestResult =
  | { status: "ok"; text: string }
  | { status: "untrusted"; fingerprint: string; changed: boolean };

export type UploadAction = "upload" | "overwrite" | "skip";
export type UploadPhase = "waiting" | "uploading" | "ok" | "skipped" | "failed" | "cancelled";

export interface UploadItem {
  path: string;
  file: string;
  action: UploadAction;
  phase: UploadPhase;
  sent: number;
  total: number;
  msg: string;
}

export interface ServerProgress {
  serverId: string;
  name: string;
  /** 这台服务器上的上传目录，如 `/patch/2026/1229`。 */
  dir: string;
  items: UploadItem[];
}

/** 上传任务，由后端持有：窗口销毁重建后靠它恢复进度与结果。 */
export interface UploadTask {
  id: number;
  dateDir: string;
  servers: ServerProgress[];
  finished: boolean;
  cancelled: boolean;
}

export interface Conflict {
  serverId: string;
  server: string;
  file: string;
  size: number;
  /** Unix 秒；服务器不给就是 null。 */
  modified: number | null;
}

export interface StartItem { serverId: string; path: string; action: UploadAction }

export const uploadServers = () => invoke<UploadServers>("upload_servers");
export const uploadServerSave = (input: UploadServerInput) => invoke<UploadServers>("upload_server_save", { input });
export const uploadServerDelete = (id: string) => invoke<UploadServers>("upload_server_delete", { id });
export const uploadServerTest = (input: UploadServerInput) => invoke<TestResult>("upload_server_test", { input });
export const uploadFileSizes = (paths: string[]) => invoke<number[]>("upload_file_sizes", { paths });
export const uploadCheck = (dateDir: string, serverIds: string[], paths: string[]) =>
  invoke<Conflict[]>("upload_check", { dateDir, serverIds, paths });
export const uploadStart = (dateDir: string, items: StartItem[]) => invoke<UploadTask>("upload_start", { dateDir, items });
export const uploadTask = () => invoke<UploadTask | null>("upload_task");
export const uploadTaskClear = () => invoke<void>("upload_task_clear");
export const uploadCancel = () => invoke<void>("upload_cancel");
export const onUploadTask = (handler: (t: UploadTask) => void) => listen<UploadTask>("upload:task", handler);

export const PROTOCOL_LABEL: Record<Protocol, string> = { ftp: "FTP", ftps: "FTPS", sftp: "SFTP" };
export const DEFAULT_PORT: Record<Protocol, number> = { ftp: 21, ftps: 21, sftp: 22 };

/** 「年/月日」目录，按本机日期。确认时取一次、整批共用：跨零点也不会和确认框里写的不一样。 */
export function dateDir(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${two(d.getMonth() + 1)}${two(d.getDate())}`;
}

export const remoteDir = (s: Pick<UploadServer, "root">, dir: string) => `${s.root}/${dir}/`;

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const conflictKey = (c: Pick<Conflict, "serverId" | "file">) => `${c.serverId}\n${c.file}`;

/** 每个「服务器 × 文件」一项，有同名的按用户的选择；没选的一律跳过，正式环境不默认覆盖。 */
export function startItems(serverIds: string[], paths: string[], conflicts: Conflict[],
  choices: Record<string, "skip" | "overwrite">): StartItem[] {
  const existing = new Set(conflicts.map(conflictKey));
  return serverIds.flatMap((serverId) => paths.map((path) => {
    const key = conflictKey({ serverId, file: baseName(path) });
    return { serverId, path, action: existing.has(key) ? choices[key] ?? "skip" : "upload" };
  }));
}

/** 「重传失败的」：只重传失败和取消的，沿用当时的选择（覆盖还是普通上传）。 */
export function retryItems(task: UploadTask): StartItem[] {
  return task.servers.flatMap((s) => s.items
    .filter((i) => i.phase === "failed" || i.phase === "cancelled")
    .map((i) => ({ serverId: s.serverId, path: i.path, action: i.action })));
}

/** 这批里的补丁包（去重，按出现顺序）：窗口重建后用它恢复文件列表。 */
export const taskPaths = (task: UploadTask) => [...new Set(task.servers.flatMap((s) => s.items.map((i) => i.path)))];

export function countPhases(task: UploadTask): Record<UploadPhase, number> {
  const out: Record<UploadPhase, number> = { waiting: 0, uploading: 0, ok: 0, skipped: 0, failed: 0, cancelled: 0 };
  for (const s of task.servers) for (const i of s.items) out[i.phase] += 1;
  return out;
}

/** 一个文件在一台服务器上的进度，写在文件列表的「进度」列。 */
export function progressText(server: string, i: UploadItem): string {
  switch (i.phase) {
    case "waiting": return `${server} 等待`;
    case "uploading": return i.total
      ? `${server} ${Math.floor((i.sent / i.total) * 100)}%（${formatSize(i.sent)}/${formatSize(i.total)}）`
      : `${server} 上传中`;
    case "ok": return `${server} 已完成`;
    case "skipped": return `${server} 已跳过`;
    case "failed": return `${server} 失败`;
    case "cancelled": return `${server} 已取消`;
  }
}

/** 结果列表里一个文件的说明。 */
export function resultText(i: UploadItem): string {
  switch (i.phase) {
    case "ok": return i.msg || `${i.file} 已上传`;
    case "failed": return `${i.file} 失败：${i.msg}`;
    default: return `${i.file} ${i.msg || progressText("", i).trim()}`;
  }
}
