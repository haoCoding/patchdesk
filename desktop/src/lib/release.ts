import { invoke, listen } from "./tauri";

/**
 * 发版业务的类型、命令与纯函数。协议见 docs/发版服务协议说明.md。
 * 密钥只在保存 / 测试连接时从前端发往后端，后端从不回传。
 */
export interface ReleaseEnv {
  id: string;
  name: string;
  url: string;
  user: string;
  hasSecret: boolean;
}

export interface ReleaseEnvs {
  envs: ReleaseEnv[];
  /** 上次提交选的是「按顺序发」。 */
  serial: boolean;
}

/** `id` 为空 = 新增；`secret` 为空 = 保留已保存的密钥。 */
export interface ReleaseEnvInput {
  id: string | null;
  name: string;
  url: string;
  user: string;
  secret: string | null;
}

export interface ReleaseRow {
  path: string;
  /** 「部署到」选的环境；`null` = 所有环境。 */
  envId: string | null;
  questionid: string;
  tester: string;
  note: string;
}

export type EnvPhase = "waiting" | "sending" | "ok" | "failed";

/** 一个环境的提交 / 重启结果。 */
export interface EnvProgress {
  envId: string;
  name: string;
  phase: EnvPhase;
  /** 成功时是服务端的回复，失败时是错误详情。 */
  msg: string;
  /** 失败但单据可能已建好：除了连不上都算。 */
  uncertain: boolean;
}

/** 提交任务，由后端持有：窗口销毁重建后靠它恢复表格与结果。 */
export interface ReleaseTask {
  id: number;
  memo: string;
  restart: boolean;
  serial: boolean;
  rows: ReleaseRow[];
  envs: EnvProgress[];
  finished: boolean;
}

export const ALL_ENVS_LABEL = "所有环境";

export interface BillRow {
  crowno: string;
  files: string;
  questionid: string;
  tester: string;
  state: string;
  failreason: string;
}

export interface Bill {
  vbillcode: string;
  time: string;
  status: string;
  memo: string;
  rows: BillRow[];
}

export type WaitPhase = "waiting" | "down" | "up" | "notDown" | "timeout" | "cancelled";

export interface WaitTarget {
  label: string;
  phase: WaitPhase;
  elapsedMs: number;
  doneMs: number | null;
}

export interface WaitEvent {
  run: number;
  elapsedMs: number;
  /** 每个环境从发出重启起各自计时：按顺序发时后面的环境会晚加入。 */
  targets: WaitTarget[];
  finished: boolean;
}

export const releaseEnvs = () => invoke<ReleaseEnvs>("release_envs");
export const releaseEnvSave = (input: ReleaseEnvInput) => invoke<ReleaseEnvs>("release_env_save", { input });
export const releaseEnvDelete = (id: string) => invoke<ReleaseEnvs>("release_env_delete", { id });
export const releaseEnvTest = (input: ReleaseEnvInput) => invoke<string>("release_env_test", { input });
export const releaseSubmit = (memo: string, restart: boolean, serial: boolean, rows: ReleaseRow[]) =>
  invoke<ReleaseTask>("release_submit", { memo, restart, serial, rows });
export const releaseTask = () => invoke<ReleaseTask | null>("release_task");
export const releaseTaskClear = () => invoke<void>("release_task_clear");
export const releaseRestart = (envIds: string[]) => invoke<EnvProgress[]>("release_restart", { envIds });
export const releaseRecent = (envId: string) => invoke<Bill[]>("release_recent", { envId });
export const releaseWait = () => invoke<WaitEvent | null>("release_wait");
export const releaseWaitCancel = () => invoke<void>("release_wait_cancel");
export const releaseWaitDismiss = () => invoke<void>("release_wait_dismiss");
export const releasePickZips = () => invoke<string[]>("release_pick_zips");
export const onReleaseTask = (handler: (t: ReleaseTask) => void) => listen<ReleaseTask>("release:task", handler);
export const onReleaseWait = (handler: (e: WaitEvent) => void) => listen<WaitEvent>("release:wait", handler);

/**
 * 后端发版命令抛的是 `{ code, detail, hint? }` 对象。detail 已经是中文（含服务端自己的 msg），
 * 原样显示：服务端的提示往往就是定位问题的全部线索。
 */
export function releaseErrorText(e: unknown): string {
  if (e && typeof e === "object" && "detail" in e) {
    const { detail, hint } = e as { detail: string; hint?: string };
    return hint ? `${detail}（${hint}）` : detail;
  }
  return String(e);
}

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** 新行：默认部署到所有环境；包名按「清单号_描述_日期.zip」命名时预填清单号。 */
export const newReleaseRow = (path: string): ReleaseRow => ({
  path,
  envId: null,
  questionid: /^(\d+)_/.exec(baseName(path))?.[1] ?? "",
  tester: "",
  note: "",
});

/** 要追加的补丁包：只收 zip，同一个文件不重复加（Windows 路径不分大小写）。 */
export function newZips(existing: string[], paths: string[]): string[] {
  const key = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  const seen = new Set(existing.map(key));
  return paths.filter((p) => p.toLowerCase().endsWith(".zip") && !seen.has(key(p)) && seen.add(key(p)));
}

export function addZips(rows: ReleaseRow[], paths: string[]): ReleaseRow[] {
  return [...rows, ...newZips(rows.map((r) => r.path), paths).map(newReleaseRow)];
}

/** 这次会发往哪些环境：有一行选了「所有环境」就是全部，否则是各行选中的，按设置里的顺序。 */
export function releaseTargets(envs: ReleaseEnv[], rows: ReleaseRow[]): ReleaseEnv[] {
  return envs.filter((e) => rows.some((r) => r.envId === null || r.envId === e.id));
}

/** 结果列表里一个环境的说明。 */
export function progressText(p: EnvProgress): string {
  switch (p.phase) {
    case "waiting": return "等待发送";
    case "sending": return "已提交，等待服务器处理…测试环境会同步部署，可能要几分钟";
    case "ok": return p.msg || "提交成功";
    case "failed": return p.uncertain
      ? `提交失败：${p.msg}。单据可能已建好，请先到「最近发版」查看再决定是否重发`
      : `提交失败：${p.msg}`;
  }
}

/** 发版单状态的徽章颜色：按服务端返回的文字粗分，不认识的一律中性。 */
export function statusVariant(text: string): "success" | "destructive" | "secondary" {
  if (/失败|不通过|回滚/.test(text)) return "destructive";
  if (/上线|成功|已部署/.test(text)) return "success";
  return "secondary";
}

/** 等待横幅里一个环境的进度文字。 */
export function waitText(t: WaitTarget): string {
  const time = (ms: number) => `${Math.floor(ms / 60000)} 分 ${Math.floor(ms / 1000) % 60} 秒`;
  switch (t.phase) {
    case "waiting": return `${t.label} 等待停止 ${time(t.elapsedMs)}`;
    case "down": return `${t.label} 已停止，等待启动 ${time(t.elapsedMs)}`;
    case "up": return `${t.label} 已重启，用时 ${time(t.doneMs ?? t.elapsedMs)}`;
    case "notDown": return `${t.label} 2 分钟内没有停止，可能没有重启，请到服务器上确认`;
    case "timeout": return `${t.label} 停止后 15 分钟内没有启动完成，请到服务器上确认`;
    case "cancelled": return `${t.label} 已停止等待`;
  }
}
