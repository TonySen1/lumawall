import { t } from "../lib/i18n";
import brandIcon from "../assets/brand-icon.png";
import { windowControls } from "../lib/api";
import { IconMinus, IconSquare, IconX } from "./icons";

export function TitleBar() {
  return (
    <header className="relative z-30 flex h-11 shrink-0 items-center gap-3 border-b border-line bg-chrome pl-4 pr-1.5 backdrop-blur-xl">
      {/* 品牌区 */}
      <div className="flex items-center gap-2.5" data-tauri-drag-region>
        <BrandMark />
        <span className="text-[13.5px] font-semibold tracking-[0.01em] text-text" data-tauri-drag-region>
          LumaWall
        </span>
      </div>

      {/* 可拖拽留白 */}
      <div
        className="flex-1 self-stretch"
        data-tauri-drag-region
        onDoubleClick={() => void windowControls.toggleMaximize()}
      />

      {/* 原生风格窗口控制按钮 */}
      <div className="flex items-center gap-0.5">
        <button
          aria-label={t("最小化")}
          title={t("最小化")}
          onClick={() => void windowControls.minimize()}
          className="inline-flex h-8 w-9 items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-chip-hover hover:text-text"
        >
          <IconMinus size={15} />
        </button>
        <button
          aria-label={t("最大化或还原")}
          title={t("最大化 / 还原")}
          onClick={() => void windowControls.toggleMaximize()}
          className="inline-flex h-8 w-9 items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-chip-hover hover:text-text"
        >
          <IconSquare size={14} />
        </button>
        <button
          aria-label={t("关闭到托盘")}
          title={t("最小化到系统托盘")}
          onClick={() => void windowControls.close()}
          className="inline-flex h-8 w-9 items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-danger/85 hover:text-white"
        >
          <IconX size={15} />
        </button>
      </div>
    </header>
  );
}

function BrandMark() {
  return (
    <img
      src={brandIcon}
      width={22}
      height={22}
      alt=""
      aria-hidden="true"
      draggable={false}
      className="h-[22px] w-[22px] shrink-0 select-none drop-shadow-[0_2px_10px_rgba(var(--brand-rgb),.45)]"
    />
  );
}
