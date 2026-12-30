import { useState } from "react";
import { Card } from "../ui/card";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { InlineNotice } from "../ui/notice";
import { EmptyState } from "../ui/EmptyState";
import { FtpPanes } from "./FtpPanes";
import { TransferList } from "./TransferList";
import { useUploadServers } from "../../hooks/useUpload";
import { releaseErrorText } from "../../lib/release";

/** 上次看的是哪个 FTP 环境：切到别的页面再回来还是它。 */
let lastServer: string | null = null;

/** FTP 页：顶部页签切换 FTP 环境，下面是本地 / 远程双栏和传输列表。 */
export function FtpTab({ onNavigate }: { onNavigate: (tab: string, anchor?: string) => void }) {
  const { data, error } = useUploadServers();
  const [active, setActive] = useState(lastServer);
  const servers = data?.servers ?? [];
  const server = servers.find((s) => s.id === active) ?? servers[0];
  const manage = () => onNavigate("settings", "upload-servers");
  return <section className="shell-page" style={{ maxWidth: 1280 }}>
    <div className="flex items-center justify-between gap-3"><h1>FTP</h1>
      {servers.length > 0 && <Button variant="ghost" size="sm" onClick={manage}><Icon name="settings" size={14} />管理 FTP</Button>}</div>
    {error && <InlineNotice variant="error">读取 FTP 配置失败：{releaseErrorText(error)}</InlineNotice>}
    {data && !server && <Card className="shell-group"><EmptyState icon="server" className="py-12"
      description="还没有 FTP 环境。先添加一个 FTP / FTPS / SFTP 服务器。"
      action={<Button onClick={manage}><Icon name="plus" size={16} />添加 FTP</Button>} /></Card>}
    {data && server && <>
      <nav className="shell-sections" aria-label="FTP 环境">
        {servers.map((s) => <button key={s.id} aria-current={s.id === server.id ? "location" : undefined}
          onClick={() => { lastServer = s.id; setActive(s.id); }}>{s.name}</button>)}
      </nav>
      <FtpPanes key={server.id} server={server} policy={data.conflict} onNavigate={onNavigate} />
    </>}
    <TransferList />
  </section>;
}
