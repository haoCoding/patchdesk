import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";

/**
 * 把文件拖进窗口。网页的 drop 事件拿不到文件路径，只能用 Tauri 的拖放事件。
 * `enabled` 为假（正在发送）时不收。返回是否正拖着文件悬停在窗口上。
 */
export function useZipDrop(onPaths: (paths: string[]) => void, enabled: boolean): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef({ onPaths, enabled });
  latest.current = { onPaths, enabled };
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "over" || payload.type === "enter") setOver(latest.current.enabled);
      else setOver(false);
      if (payload.type === "drop" && latest.current.enabled) latest.current.onPaths(payload.paths);
    });
    return () => void off.then((f) => f());
  }, []);
  return over;
}
