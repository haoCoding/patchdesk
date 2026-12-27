import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAppHidden } from "../lib/appVisibility";
import {
  onReleaseTask, onReleaseWait, releaseEnvs, releaseRecent, releaseTask, releaseWait,
  type Bill, type ReleaseEnv, type ReleaseTask, type WaitEvent,
} from "../lib/release";

export const ENVS_KEY = ["release-envs"] as const;
export const TASK_KEY = ["release-task"] as const;
export const WAIT_KEY = ["release-wait"] as const;
export const RECENT_KEY = ["release-recent"] as const;

export function useReleaseEnvs() {
  return useQuery({ queryKey: ENVS_KEY, queryFn: releaseEnvs, staleTime: Infinity });
}

/**
 * 提交任务与重启等待都由后端持有：首次取快照，之后只听事件（见 useReleaseEvents），不轮询。
 * 窗口被销毁重建时缓存也没了，重新取一次快照就恢复。
 */
export function useReleaseTask(): ReleaseTask | null {
  return useQuery({ queryKey: TASK_KEY, queryFn: releaseTask, staleTime: Infinity }).data ?? null;
}

export function useReleaseWait(): WaitEvent | null {
  return useQuery({ queryKey: WAIT_KEY, queryFn: releaseWait, staleTime: Infinity }).data ?? null;
}

/** 应用层只挂一次：页面切换会卸载，事件不能跟着丢。旧一批 / 旧一轮晚到的事件不覆盖新的。 */
export function useReleaseEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    const offs = [
      onReleaseTask((t) => {
        qc.setQueryData<ReleaseTask | null>(TASK_KEY, (old) => (old && old.id > t.id ? old : t));
        if (t.finished) void qc.invalidateQueries({ queryKey: RECENT_KEY });
      }),
      onReleaseWait((e) => qc.setQueryData<WaitEvent | null>(WAIT_KEY, (old) => (old && old.run > e.run ? old : e))),
    ];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, [qc]);
}

/**
 * 一个环境的「最近发版」：窗口可见且有密钥才取，切回页面或手动刷新才再取；不轮询。
 * 每次查询都是一次签名请求，服务端要查库，所以不跟随窗口聚焦自动重取。
 */
export function useReleaseRecent(env: ReleaseEnv) {
  const hidden = useAppHidden();
  return useQuery<Bill[]>({
    queryKey: [...RECENT_KEY, env.id],
    queryFn: () => releaseRecent(env.id),
    enabled: !hidden && env.hasSecret,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
