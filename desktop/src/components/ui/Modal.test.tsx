// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "./Modal";

vi.mock("../../hooks/usePrefersReducedMotion", () => ({ usePrefersReducedMotion: () => true }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(() => { root = createRoot(document.createElement("div")); });
afterEach(async () => { await act(async () => root.unmount()); });

const overlay = () => document.querySelector(".ui-overlay") as HTMLElement;
async function mount(closeOnOverlay: boolean, onClose: () => void) {
  await act(async () => root.render(<Modal open onClose={onClose} closeOnOverlay={closeOnOverlay} ariaLabel="表单"><input /></Modal>));
}

describe("点遮罩", () => {
  it("closeOnOverlay=false：不关，且 mousedown 不抢走弹窗里的焦点", async () => {
    const onClose = vi.fn();
    await mount(false, onClose);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    overlay().dispatchEvent(down);
    await act(async () => overlay().click());
    expect(down.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
  it("默认：点遮罩关闭", async () => {
    const onClose = vi.fn();
    await mount(true, onClose);
    await act(async () => overlay().click());
    expect(onClose).toHaveBeenCalledOnce();
  });
});
