import { Card } from "../ui/card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Icon } from "../ui/icon";
import { EmptyState } from "../ui/EmptyState";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { ALL_ENVS_LABEL, baseName, type ReleaseEnv, type ReleaseRow } from "../../lib/release";

/** 补丁表格：每行选「部署到」，空表时是拖放区（点击也能选补丁包）。`over` = 正拖着文件悬停。 */
export function ReleaseRowsCard({ envs, rows, busy, over, onPick, onChange, onRemove }: {
  envs: ReleaseEnv[];
  rows: ReleaseRow[];
  busy: boolean;
  over: boolean;
  onPick: () => void;
  onChange: (i: number, patch: Partial<ReleaseRow>) => void;
  onRemove: (i: number) => void;
}) {
  const ring = over ? { outline: "2px dashed hsl(var(--primary))", outlineOffset: 2 } : undefined;
  // EmptyState 里有 div / p，不能放进 <button>，整块卡片当按钮用
  if (rows.length === 0) return <Card role="button" tabIndex={busy ? -1 : 0} aria-disabled={busy} aria-label="选择补丁包"
    className={`shell-group ${busy ? "" : "cursor-pointer transition-colors hover:bg-muted/40"}`} style={{ borderStyle: "dashed", ...ring }}
    onClick={() => { if (!busy) onPick(); }}
    onKeyDown={(e) => { if (!busy && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onPick(); } }}>
    <EmptyState icon="package" className="py-10"
      description="把补丁 zip 拖到这里，或点击这里选择。包名以「问题清单号_」开头会自动填好清单号。" />
  </Card>;
  const field = (i: number, key: "questionid" | "tester" | "note", label: string) =>
    <Input aria-label={label} className="h-8" value={rows[i][key]} disabled={busy} spellCheck={false}
      placeholder={key === "note" ? "可选" : undefined} onChange={(e) => onChange(i, { [key]: e.target.value })} />;
  return <Card className="shell-group" style={{ padding: 0, overflow: "hidden", ...ring }}>
    <Table style={{ tableLayout: "fixed" }}>
      <colgroup><col /><col style={{ width: 128 }} /><col style={{ width: 104 }} /><col style={{ width: 96 }} /><col style={{ width: 150 }} /><col style={{ width: 48 }} /></colgroup>
      <TableHeader><TableRow>
        <TableHead>补丁包</TableHead><TableHead>部署到</TableHead><TableHead>问题清单号</TableHead>
        <TableHead>测试人</TableHead><TableHead>备注</TableHead><TableHead />
      </TableRow></TableHeader>
      <TableBody>{rows.map((row, i) => <TableRow key={row.path}>
        <TableCell className="truncate font-mono text-xs" title={row.path}>{baseName(row.path)}</TableCell>
        <TableCell>
          <select aria-label="部署到" value={row.envId ?? ""} disabled={busy}
            className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm"
            onChange={(e) => onChange(i, { envId: e.target.value || null })}>
            <option value="">{ALL_ENVS_LABEL}</option>
            {envs.map((env) => <option key={env.id} value={env.id}>{env.name}</option>)}
            {row.envId && !envs.some((e) => e.id === row.envId) && <option value={row.envId}>（已删除的环境）</option>}
          </select>
        </TableCell>
        <TableCell>{field(i, "questionid", "问题清单号")}</TableCell>
        <TableCell>{field(i, "tester", "测试人")}</TableCell>
        <TableCell>{field(i, "note", "备注")}</TableCell>
        <TableCell><Button variant="ghost" size="icon" aria-label={`移除 ${baseName(row.path)}`} disabled={busy}
          onClick={() => onRemove(i)}><Icon name="close" size={16} /></Button></TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>;
}
