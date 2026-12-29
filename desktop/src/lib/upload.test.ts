import { describe, expect, it } from "vitest";
import { dateDir, formatSize, progressText, retryItems, startItems, taskPaths, type UploadItem, type UploadTask } from "./upload";

const item = (path: string, patch: Partial<UploadItem> = {}): UploadItem => ({
  path, file: path.split("\\").pop()!, action: "upload", phase: "ok", sent: 0, total: 0, msg: "", ...patch,
});

describe("正式上传", () => {
  it("日期目录是「年/月日」，月日补零", () => {
    expect(dateDir(new Date(2026, 11, 29))).toBe("2026/1229");
    expect(dateDir(new Date(2027, 0, 5))).toBe("2027/0105");
  });

  it("有同名的按选择，没选的一律跳过，没同名的普通上传", () => {
    const paths = ["D:\\p\\a.zip", "D:\\p\\b.zip"];
    const conflicts = [
      { serverId: "s1", server: "正式A", file: "a.zip", size: 1, modified: null },
      { serverId: "s2", server: "正式B", file: "b.zip", size: 1, modified: null },
    ];
    expect(startItems(["s1", "s2"], paths, conflicts, { "s1\na.zip": "overwrite" })).toEqual([
      { serverId: "s1", path: paths[0], action: "overwrite" },
      { serverId: "s1", path: paths[1], action: "upload" },
      { serverId: "s2", path: paths[0], action: "upload" },
      { serverId: "s2", path: paths[1], action: "skip" },
    ]);
  });

  it("重传只拿失败和取消的，沿用当时的选择；文件列表去重", () => {
    const task: UploadTask = {
      id: 1, dateDir: "2026/1229", finished: true, cancelled: false,
      servers: [
        { serverId: "s1", name: "正式A", dir: "/patch/2026/1229", items: [item("D:\\a.zip"), item("D:\\b.zip", { phase: "failed", action: "overwrite" })] },
        { serverId: "s2", name: "正式B", dir: "/patch/2026/1229", items: [item("D:\\a.zip", { phase: "cancelled" }), item("D:\\b.zip", { phase: "skipped", action: "skip" })] },
      ],
    };
    expect(retryItems(task)).toEqual([
      { serverId: "s1", path: "D:\\b.zip", action: "overwrite" },
      { serverId: "s2", path: "D:\\a.zip", action: "upload" },
    ]);
    expect(taskPaths(task)).toEqual(["D:\\a.zip", "D:\\b.zip"]);
  });

  it("进度文字与大小", () => {
    expect(progressText("正式A", item("a.zip", { phase: "uploading", sent: 512 * 1024, total: 2 * 1024 * 1024 }))).toBe("正式A 25%（512 KB/2.0 MB）");
    expect(progressText("正式B", item("a.zip", { phase: "waiting" }))).toBe("正式B 等待");
    expect(formatSize(100)).toBe("1 KB");
  });
});
