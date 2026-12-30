import { useEffect, useMemo, useState } from "react";
import { usePalettePinyin } from "../hooks/usePalettePinyin";
import { searchPalette, recordPaletteUse, recentPaletteIds } from "../lib/paletteSearch";
import { isWindows } from "../lib/platform";
import { isImeComposing } from "../lib/utils";
import { Icon } from "./ui/icon";
import { Modal } from "./ui/Modal";

const entries = [
  { id: "page:release", label: "发版", keywords: "提交 补丁 zip patch" },
  { id: "page:release:recent", label: "最近发版", keywords: "发版单 重启 recent" },
  { id: "page:upload", label: "FTP", keywords: "ftp sftp ftps 上传 下载 远程目录" },
  { id: "general", label: "设置", keywords: "settings 偏好 常规" },
  { id: "release-envs", label: "发版环境", section: "发版", keywords: "服务地址 密钥 用户编码" },
  { id: "upload-servers", label: "FTP 环境", section: "FTP", keywords: "ftp sftp ftps 服务器 指纹 同名文件" },
  { id: "autostart", label: "开机自启", section: "常规", keywords: "启动 autostart" },
  { id: "release", label: "关窗时释放界面内存", section: "常规", keywords: "关闭 隐藏 托盘" },
  { id: "style", label: "界面风格", section: "外观", keywords: "经典 柔光玻璃 外观" },
  { id: "theme", label: "切换明暗", section: "外观", keywords: "深色 浅色 主题 theme" },
  { id: "install", label: "安装目录", section: "安装与关于", keywords: "位置 路径" },
  { id: "shortcut", label: "桌面快捷方式", section: "安装与关于" },
  { id: "history", label: "更新历史", section: "安装与关于", keywords: "关于 changelog" },
  { id: "repo", label: "仓库", section: "安装与关于", keywords: "github" },
];

type Props = { open: boolean; platform?: string; onClose: () => void;
  onNavigate: (tab: string, anchor?: string) => void };

export function CommandPalette(props: Props) {
  return <Modal open={props.open} onClose={props.onClose} ariaLabel="搜索页面与设置" className="modal-surface rounded-2xl">
    <Results {...props} />
  </Modal>;
}

function Results({ platform, onNavigate }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const items = useMemo(() => entries.filter(item => item.id !== "shortcut" || isWindows(platform)), [platform]);
  const prepared = usePalettePinyin(items);
  const recent = useMemo(() => recentPaletteIds(items), [items]);
  const matches = searchPalette(prepared, query);
  if (!query.trim()) {
    const rank = (id: string) => recent.includes(id) ? recent.indexOf(id) : recent.length;
    matches.sort((a, b) => rank(a.item.id) - rank(b.item.id));
  }
  const selected = matches[index]?.item;
  const choose = (id: string) => {
    recordPaletteUse(id);
    // page:页面[:页内页签]，如 page:release:recent
    if (id.startsWith("page:")) onNavigate(...(id.slice(5).split(":") as [string, string?]));
    else onNavigate("settings", id);
  };
  useEffect(() => {
    document.getElementById("command-" + selected?.id)?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return <div className="shell-palette">
    <input role="combobox" aria-label="搜索页面与设置" placeholder="搜索页面与设置" value={query}
      aria-controls="commands" aria-expanded="true" aria-activedescendant={selected && "command-" + selected.id}
      onChange={e => { setQuery(e.target.value); setIndex(0); }}
      onKeyDown={e => {
        if (isImeComposing(e.nativeEvent) || !matches.length) return;
        if (e.key === "Enter" && selected) { e.preventDefault(); choose(selected.id); }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setIndex((index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        }
      }} />
    <div role="listbox" id="commands" aria-label="搜索结果">
      {matches.map(({ item }, i) => <button type="button" key={item.id} role="option" tabIndex={-1}
        id={"command-" + item.id} aria-selected={i === index} onMouseMove={() => setIndex(i)}
        onMouseDown={e => e.preventDefault()} onClick={() => choose(item.id)}>
        <Icon name={item.id.startsWith("page:") ? "monitor" : "settings"} size={16} />{item.label}
        <small>{!query.trim() && recent.includes(item.id) ? "最近使用" : item.section && "设置 · " + item.section}</small>
      </button>)}
    </div>
    {!matches.length && <p className="p-4 text-center text-muted-foreground" role="status">没有匹配的页面或设置</p>}
  </div>;
}
