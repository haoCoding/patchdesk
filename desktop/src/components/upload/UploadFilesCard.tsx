import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { EmptyState } from "../ui/EmptyState";
import { Icon } from "../ui/icon";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { baseName } from "../../lib/release";
import { formatSize } from "../../lib/upload";

/** 要上传的补丁包。上传中多一列「进度」：每台服务器各一段。 */
export function UploadFilesCard({ paths, sizes, progress, over, busy, onRemove }: {
  paths: string[]; sizes?: number[]; progress?: Record<string, string>; over: boolean; busy: boolean;
  onRemove: (path: string) => void;
}) {
  const ring = over ? { outline: "2px dashed hsl(var(--primary))", outlineOffset: 2 } : undefined;
  if (paths.length === 0) return <Card className="shell-group" style={{ borderStyle: "dashed", ...ring }}>
    <EmptyState icon="package" className="py-10" description="把补丁 zip 拖到这里，或点右上角「选择补丁包」。" />
  </Card>;
  return <Card className="shell-group" style={{ padding: 0, overflow: "hidden", ...ring }}>
    <Table>
      <colgroup><col /><col style={{ width: 96 }} />{progress && <col style={{ width: 240 }} />}<col style={{ width: 44 }} /></colgroup>
      <TableHeader><TableRow><TableHead>补丁包</TableHead><TableHead>大小</TableHead>{progress && <TableHead>进度</TableHead>}<TableHead /></TableRow></TableHeader>
      <TableBody>{paths.map((p, i) => <TableRow key={p}>
        <TableCell className="truncate font-mono text-xs" title={p}>{baseName(p)}</TableCell>
        <TableCell className="text-xs text-muted-foreground">{sizes?.[i] === undefined ? "" : formatSize(sizes[i])}</TableCell>
        {progress && <TableCell className="text-xs">{progress[p]}</TableCell>}
        <TableCell><Button variant="ghost" size="icon" aria-label={`移除 ${baseName(p)}`} disabled={busy} onClick={() => onRemove(p)}>
          <Icon name="close" size={16} /></Button></TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>;
}
