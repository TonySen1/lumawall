import { t } from "../lib/i18n";
import { createContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconX } from "./icons";
import { IconButton } from "./ui";

const key = "lumawall.interactions.v1";
const defaults = { motion: "system", preview: true, delay: 140, compact: false, sort: "updated", favorites: [] as string[] };
type Options = typeof defaults;
export const Interactions = createContext({
  options: defaults, reduced: false, change: (_patch: Partial<Options>) => {},
});

export function useInteractions() {
  const [options, setOptions] = useState<Options>(() => {
    try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) || "{}") }; }
    catch { return defaults; }
  });
  const [system, setSystem] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setSystem(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const reduced = system || options.motion === "reduce";
  useLayoutEffect(() => {
    document.documentElement.dataset.motion = reduced ? "reduce" : "normal";
    try { localStorage.setItem(key, JSON.stringify(options)); } catch { /* 仅本次生效 */ }
  }, [options, reduced]);
  return { options, reduced, change: (patch: Partial<Options>) => setOptions(v => ({ ...v, ...patch })) };
}

export function Shortcuts({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={t("键盘快捷键")} onCancel={close}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      className="anim-pop m-auto w-[420px] rounded-2xl border border-line-strong bg-popover text-text shadow-[var(--shadow-pop)] backdrop:bg-black/45 backdrop:backdrop-blur-sm">
      <div className="p-5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">{t("键盘快捷键")}</h2>
          <IconButton label={t("关闭快捷键")} onClick={close}><IconX size={16} /></IconButton>
        </div>
        {[
          [t("壁纸库 / 显示器 / 设置"), "Ctrl + 1 / 2 / 3"],
          [t("搜索壁纸"), "Ctrl + K"],
          [t("搜索设置"), "Ctrl + ,"],
          [t("暂停 / 继续壁纸"), "Ctrl + Shift + P"],
          [t("从搜索框进入壁纸列表"), "↓"],
          [t("移动焦点或切换分段选项"), "← ↑ ↓ →"],
          [t("跳到首项 / 末项"), "Home / End"],
          [t("收藏 / 取消收藏焦点壁纸"), "F"],
          [t("查看壁纸详情"), "Enter"],
          [t("应用焦点壁纸到快捷目标"), "Ctrl + Enter"],
          [t("取消编辑或关闭当前层"), "Esc"],
          [t("快捷键帮助"), "F1"],
        ].map(([label, keys]) => (
          <div key={keys} className="flex items-center justify-between gap-3 [&>kbd]:shrink-0 border-t border-line py-2 text-[13px]">
            {label}<kbd>{keys}</kbd>
          </div>
        ))}
      </div>
    </dialog>
  );
}
