import { useQuery } from "@tanstack/react-query";
import { invoke, invokeOrToast } from "../../lib/tauri";
import { SettingsRow } from "../ui/SettingsRow";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";

export function InstallRow() {
  const { data } = useQuery({ queryKey: ["install-dir"], queryFn: () => invoke<string>("install_dir"),
    staleTime: Infinity, retry: false });
  return <SettingsRow id="install" label="安装目录" sub={data || "在文件管理器中查看应用位置"}
    control={<Button variant="outline" size="sm" onClick={() => void invokeOrToast("reveal_install_dir", undefined, "打开安装目录失败")}>
      <Icon name="folder" size={16} />打开
    </Button>} />;
}
