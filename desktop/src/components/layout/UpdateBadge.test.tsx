// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdateBadge } from "./UpdateBadge";

const state = { status: "error", error: "404", errorCode: "manifest", errorToastAllowed: false };
vi.mock("../ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("../../contexts/UpdateContext", () => ({
  AUTO_RESTART_DELAY_SECS: 8,
  friendlyError: () => ({ friendly: "更新服务器上暂时没有可用的更新信息" }),
  useUpdate: () => ({ ...state, update: null, progress: 0, restarting: false, autoRestartIn: null, manualCheck: false,
    manualCheckForUpdate: vi.fn(), acknowledgeUptodate: vi.fn(), isDismissed: () => false }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root, host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); });

describe("更新徽章的失败态", () => {
  it("自动检查失败：仍显示版本号，不亮「重试」", async () => {
    state.errorToastAllowed = false;
    await act(async () => root.render(<UpdateBadge currentVersion="0.1.1" />));
    expect(host.textContent).toBe("v0.1.1");
  });
  it("用户主动检查失败：也回到版本号（原因走 toast）", async () => {
    state.errorToastAllowed = true;
    await act(async () => root.render(<UpdateBadge currentVersion="0.1.1" />));
    expect(host.textContent).toBe("v0.1.1");
  });
});
