import { useState } from "react";
import { Card } from "../ui/card";
import { Badge } from "../ui/badge";
import { Icon } from "../ui/icon";
import { InlineNotice } from "../ui/notice";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { useReleaseRecent } from "../../hooks/useRelease";
import { releaseErrorText, statusVariant, type Bill, type ReleaseEnv } from "../../lib/release";

function BillRows({ bill }: { bill: Bill }) {
  if (bill.rows.length === 0) return <p className="px-4 pb-3 text-xs text-muted-foreground">这张单子没有补丁行</p>;
  return <div className="px-4 pb-3"><Table>
    <TableHeader><TableRow><TableHead>行号</TableHead><TableHead>补丁包</TableHead><TableHead>问题单号</TableHead>
      <TableHead>测试人</TableHead><TableHead>执行状态</TableHead><TableHead>失败原因</TableHead></TableRow></TableHeader>
    <TableBody>{bill.rows.map((row, i) => <TableRow key={`${i}-${row.crowno}`}>
      <TableCell>{row.crowno}</TableCell><TableCell className="font-mono text-xs">{row.files}</TableCell>
      <TableCell>{row.questionid}</TableCell><TableCell>{row.tester}</TableCell>
      <TableCell><Badge variant={statusVariant(row.state)}>{row.state}</Badge></TableCell>
      <TableCell className={row.failreason ? "text-destructive-ink" : undefined}>{row.failreason || "—"}</TableCell>
    </TableRow>)}</TableBody>
  </Table></div>;
}

/** 「最近发版」里一个环境的一组：各自查询、各自展开——不同环境的单号可能相同。 */
export function RecentGroup({ env, onSettings }: { env: ReleaseEnv; onSettings: () => void }) {
  const recent = useReleaseRecent(env);
  const [open, setOpen] = useState<string | null>(null);
  const updated = recent.dataUpdatedAt
    ? new Date(recent.dataUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + " 更新" : "";
  const body = !env.hasSecret
    ? <p className="px-4 py-4 text-xs text-muted-foreground">还没有设置个人密钥，<button type="button" className="text-primary underline-offset-4 hover:underline" onClick={onSettings}>到设置里填写</button>后再查</p>
    : recent.error ? <InlineNotice variant="error" className="m-3">查询失败：{releaseErrorText(recent.error)}</InlineNotice>
    : recent.isPending ? <p className="px-4 py-4 text-xs text-muted-foreground">正在查询…</p>
    : recent.data.length === 0 ? <p className="px-4 py-4 text-xs text-muted-foreground">这个环境还没有我提交的发版单</p>
    : recent.data.map((bill) => <div key={bill.vbillcode} className="border-b last:border-0">
      <button type="button" aria-expanded={open === bill.vbillcode} onClick={() => setOpen(open === bill.vbillcode ? null : bill.vbillcode)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/50">
        <Icon name={open === bill.vbillcode ? "chevronDown" : "arrowRight"} size={14} />
        <code className="text-xs">{bill.vbillcode}</code><Badge variant={statusVariant(bill.status)}>{bill.status}</Badge>
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={bill.memo}>{bill.memo}</span>
        <span className="text-xs text-muted-foreground">{bill.time}</span>
      </button>
      {open === bill.vbillcode && <BillRows bill={bill} />}
    </div>);
  return <Card className="shell-group" style={{ padding: 0, overflow: "hidden" }} aria-label={`环境 ${env.name}`}>
    <div className="flex items-center gap-2 border-b px-4 py-2 text-sm"><b>{env.name}</b>
      <span className="text-xs text-muted-foreground">{updated}</span>
      {recent.isFetching && <Icon name="spinner" size={14} className="animate-spin text-muted-foreground" />}</div>
    {body}
  </Card>;
}
