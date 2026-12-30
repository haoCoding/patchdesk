import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * 右键菜单：贴着鼠标位置弹出，超出窗口就往回收。点外面、Esc、滚动、窗口失焦都关。
 * 菜单项用 `MenuItem`，上下方向键在项之间移动。
 */
export function ContextMenu({ at, onClose, children }: {
  at: { x: number; y: number };
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPos({
      left: Math.max(4, Math.min(at.x, window.innerWidth - el.offsetWidth - 4)),
      top: Math.max(4, Math.min(at.y, window.innerHeight - el.offsetHeight - 4)),
    });
    el.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
      if (!items.length) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1].focus();
    };
    const close = () => onClose();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} role="menu" onContextMenu={(e) => e.preventDefault()}
      className="ui-surface fixed z-50 w-56 rounded-lg border border-border bg-card p-1 shadow-lg"
      style={pos ?? { left: at.x, top: at.y, visibility: "hidden" }}>
      {children}
    </div>,
    document.body,
  );
}
