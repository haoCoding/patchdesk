import { describe, expect, it } from "vitest";
import { addZips, newReleaseRow, progressText, releaseErrorText, releaseTargets, statusVariant, waitText, type ReleaseEnv } from "./release";

const env = (id: string): ReleaseEnv => ({ id, name: id, url: "http://a.example", user: "u", hasSecret: true });

describe("release helpers", () => {
  it("包名以数字_开头时预填清单号，默认部署到所有环境", () => {
    expect(newReleaseRow("D:\\p\\7691_修复_20261227.zip")).toMatchObject({ envId: null, questionid: "7691" });
    expect(newReleaseRow("/p/fix_7691.zip").questionid).toBe("");
  });
  it("追加只收 zip，路径不分大小写与斜杠去重", () => {
    const rows = addZips([], ["D:\\a\\x.zip", "D:/a/X.ZIP", "D:\\a\\y.txt", "D:\\a\\z.zip", "d:\\a\\z.zip"]);
    expect(rows.map((r) => r.path)).toEqual(["D:\\a\\x.zip", "D:\\a\\z.zip"]);
  });
  it("发往环境：有「所有环境」行就是全部，否则按设置顺序取各行所选", () => {
    const envs = [env("a"), env("b"), env("c")];
    const row = (envId: string | null) => ({ ...newReleaseRow("x.zip"), envId });
    expect(releaseTargets(envs, [row("c"), row("a")]).map((e) => e.id)).toEqual(["a", "c"]);
    expect(releaseTargets(envs, [row("b"), row(null)])).toHaveLength(3);
    expect(releaseTargets(envs, [])).toHaveLength(0);
  });
  it("失败但可能已建单时提醒先查最近发版", () => {
    const p = { envId: "a", name: "a", phase: "failed" as const, msg: "超时", uncertain: true };
    expect(progressText(p)).toContain("最近发版");
    expect(progressText({ ...p, uncertain: false })).toBe("提交失败：超时");
    expect(progressText({ ...p, phase: "ok", msg: "" })).toBe("提交成功");
  });
  it("后端错误对象原样显示 detail 与 hint", () => {
    expect(releaseErrorText({ code: "release.noSecret", detail: "没有密钥", hint: "到设置里填写" })).toBe("没有密钥（到设置里填写）");
    expect(releaseErrorText("boom")).toBe("boom");
  });
  it("状态颜色与等待文字", () => {
    expect(statusVariant("执行失败")).toBe("destructive");
    expect(statusVariant("已上线")).toBe("success");
    expect(statusVariant("审批中")).toBe("secondary");
    expect(waitText({ label: "测试A", phase: "up", elapsedMs: 0, doneMs: 125_000 })).toBe("测试A 已重启，用时 2 分 5 秒");
  });
});
