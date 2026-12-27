import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import { InlineNotice } from "../ui/notice";
import { toast } from "../ui/toast";
import { WAIT_KEY, useReleaseWait } from "../../hooks/useRelease";
import { releaseErrorText, releaseWaitCancel, releaseWaitDismiss, waitText } from "../../lib/release";

/** 重启等待横幅，放在应用顶层：切到哪一页都看得到。全部是用户自己停止的就不再显示。 */
export function WaitBanner() {
  const qc = useQueryClient();
  const wait = useReleaseWait();
  if (!wait || wait.targets.every((t) => t.phase === "cancelled")) return null;
  const text = wait.targets.map(waitText).join(" · ");
  const failed = wait.targets.some((t) => t.phase === "notDown" || t.phase === "timeout");
  const act = (f: () => Promise<void>) => () => void f().catch((e) => toast(releaseErrorText(e), "error"));
  const dismiss = act(async () => {
    await releaseWaitDismiss();
    qc.setQueryData(WAIT_KEY, null);
  });
  return <div className="px-4 pt-3">
    <InlineNotice variant={!wait.finished ? "warning" : failed ? "error" : "success"} icon={wait.finished ? undefined : "refresh"}>
      <div className="flex items-center justify-between gap-3">
        <span>{wait.finished ? "测试环境重启结果：" : "正在等待测试环境重启："}{text}</span>
        {wait.finished
          ? <Button size="sm" variant="ghost" onClick={dismiss}>知道了</Button>
          : <Button size="sm" variant="outline" onClick={act(releaseWaitCancel)}>停止等待</Button>}
      </div>
    </InlineNotice>
  </div>;
}
