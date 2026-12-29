import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { onUploadTask, uploadServers, uploadTask, type UploadTask } from "../lib/upload";

export const SERVERS_KEY = ["upload-servers"] as const;
export const UPLOAD_TASK_KEY = ["upload-task"] as const;

export function useUploadServers() {
  return useQuery({ queryKey: SERVERS_KEY, queryFn: uploadServers, staleTime: Infinity });
}

/** 上传任务由后端持有：首次取快照，之后只听事件（见 useUploadEvents），不轮询。 */
export function useUploadTask(): UploadTask | null {
  return useQuery({ queryKey: UPLOAD_TASK_KEY, queryFn: uploadTask, staleTime: Infinity }).data ?? null;
}

/** 应用层只挂一次：切到别的页面时进度事件也不能丢。旧一批晚到的事件不覆盖新的。 */
export function useUploadEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    const off = onUploadTask((t) => qc.setQueryData<UploadTask | null>(UPLOAD_TASK_KEY, (old) => (old && old.id > t.id ? old : t)));
    return () => void off.then((f) => f());
  }, [qc]);
}
