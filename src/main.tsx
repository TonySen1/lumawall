import ReactDOM from "react-dom/client";
import "./styles.css";
import App from "./App";
import { THEME_STORAGE_KEY } from "./lib/theme";
import { WallpaperRoot } from "./wallpaper/WallpaperRoot";

const params = new URLSearchParams(window.location.search);
const isWallpaper = params.get("view") === "wallpaper";

if (isWallpaper && params.has("saver")) {
  document.documentElement.style.cursor = "none";
  document.getElementById("root")!.style.pointerEvents = "none";
}

if (!isWallpaper) {
  document.documentElement.dataset.app = "ui";
  try {
    const cachedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (cachedTheme === "light" || cachedTheme === "dark") {
      document.documentElement.dataset.theme = cachedTheme;
      document.documentElement.style.colorScheme = cachedTheme;
    }
  } catch {
    /* 忽略受限存储环境 */
  }
}

// 不使用 StrictMode：桌面应用不需要开发期双挂载，
// 而且它会额外创建/销毁一轮 WebGL 上下文与视频元素。
ReactDOM.createRoot(document.getElementById("root")!).render(
  isWallpaper ? <WallpaperRoot /> : <App />,
);
