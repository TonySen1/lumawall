// 手写的 20×20 线性图标集（统一 stroke 1.6，避免引入巨型图标库）

import type { ReactNode, SVGProps } from "react";


type P = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 20, ...rest }: P, children: ReactNode) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconLayers = (p: P) =>
  base(
    p,
    <>
      <path d="M10 2.6 3.2 6.2 10 9.8l6.8-3.6L10 2.6Z" />
      <path d="m3.2 10.2 6.8 3.6 6.8-3.6" />
      <path d="m3.2 14 6.8 3.6 6.8-3.6" opacity=".55" />
    </>,
  );

export const IconMonitor = (p: P) =>
  base(
    p,
    <>
      <rect x="2.2" y="3.4" width="15.6" height="10.4" rx="1.8" />
      <path d="M7.4 17h5.2M10 13.8V17" />
    </>,
  );

export const IconSliders = (p: P) =>
  base(
    p,
    <>
      <path d="M5.5 3v5.2M5.5 12v5M14.5 3v3.2M14.5 10v7" />
      <circle cx="5.5" cy="10" r="1.9" />
      <circle cx="14.5" cy="8" r="1.9" />
    </>,
  );

export const IconPlus = (p: P) =>
  base(p, <path d="M10 4.2v11.6M4.2 10h11.6" strokeWidth={1.9} />);

export const IconSearch = (p: P) =>
  base(
    p,
    <>
      <circle cx="9" cy="9" r="5.2" />
      <path d="m13 13 3.6 3.6" />
    </>,
  );

export const IconPlay = (p: P) =>
  base(p, <path d="M7 4.6 15 10l-8 5.4V4.6Z" fill="currentColor" stroke="none" />);

export const IconPause = (p: P) =>
  base(
    p,
    <>
      <rect x="6" y="4.6" width="2.6" height="10.8" rx="1" fill="currentColor" stroke="none" />
      <rect x="11.4" y="4.6" width="2.6" height="10.8" rx="1" fill="currentColor" stroke="none" />
    </>,
  );

export const IconTrash = (p: P) =>
  base(
    p,
    <>
      <path d="M4 6h12M8 3.6h4M6.4 6l.7 9.2A1.6 1.6 0 0 0 8.7 16.8h2.6a1.6 1.6 0 0 0 1.6-1.6L13.6 6" />
      <path d="M8.8 9v4.4M11.2 9v4.4" opacity=".6" />
    </>,
  );

export const IconCheck = (p: P) =>
  base(p, <path d="m4.6 10.6 3.4 3.4 7.4-8" strokeWidth={2} />);

export const IconChevron = (p: P) => base(p, <path d="m6.4 8.4 3.6 3.6 3.6-3.6" />);

export const IconFolder = (p: P) =>
  base(p, <path d="M2.6 6.2A2 2 0 0 1 4.6 4.2h2.9l1.6 2h6.3a2 2 0 0 1 2 2v5.6a2 2 0 0 1-2 2H4.6a2 2 0 0 1-2-2V6.2Z" />);

export const IconLink = (p: P) =>
  base(
    p,
    <>
      <path d="M8.4 11.6 11.6 8.4" />
      <path d="M12.2 5.6a2.9 2.9 0 0 1 4.1 4.1l-1.9 1.9" />
      <path d="M7.8 14.4a2.9 2.9 0 0 1-4.1-4.1l1.9-1.9" />
    </>,
  );

export const IconSparkles = (p: P) =>
  base(
    p,
    <>
      <path d="M10 2.8 11.4 7 15.6 8.4 11.4 9.8 10 14l-1.4-4.2L4.4 8.4 8.6 7 10 2.8Z" />
      <path d="M15.4 12.6l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" opacity=".65" />
    </>,
  );

export const IconFilm = (p: P) =>
  base(
    p,
    <>
      <rect x="2.4" y="4.6" width="15.2" height="10.8" rx="1.8" />
      <path d="M6.6 4.6v10.8M13.4 4.6v10.8" opacity=".55" />
    </>,
  );

export const IconGlobe = (p: P) =>
  base(
    p,
    <>
      <circle cx="10" cy="10" r="6.6" />
      <path d="M3.4 10h13.2M10 3.4c1.9 2 2.8 4.2 2.8 6.6s-.9 4.6-2.8 6.6c-1.9-2-2.8-4.2-2.8-6.6s.9-4.6 2.8-6.6Z" />
    </>,
  );

export const IconImage = (p: P) =>
  base(
    p,
    <>
      <rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2" />
      <circle cx="7.2" cy="8" r="1.5" />
      <path d="m3.4 14.6 4.2-4 3 2.8 2.4-2.2 3.6 3.4" />
    </>,
  );

export const IconX = (p: P) => base(p, <path d="m5.4 5.4 9.2 9.2M14.6 5.4l-9.2 9.2" strokeWidth={1.8} />);

export const IconMinus = (p: P) => base(p, <path d="M4.6 10h10.8" strokeWidth={1.8} />);

export const IconSquare = (p: P) =>
  base(p, <rect x="4.6" y="4.6" width="10.8" height="10.8" rx="2" />);

export const IconRestore = (p: P) =>
  base(
    p,
    <>
      <path d="M4.2 8.6A6 6 0 1 1 6 14.6" />
      <path d="M3.6 4.4v4.4h4.4" />
    </>,
  );

export const IconBolt = (p: P) =>
  base(p, <path d="M11.4 2.6 4.8 11h4l-.8 6.4L15.2 9h-4l.2-6.4Z" />);

export const IconEye = (p: P) =>
  base(
    p,
    <>
      <path d="M2.4 10S5.2 5.2 10 5.2 17.6 10 17.6 10 14.8 14.8 10 14.8 2.4 10 2.4 10Z" />
      <circle cx="10" cy="10" r="2.2" />
    </>,
  );

export const IconVolume = (p: P) =>
  base(
    p,
    <>
      <path d="M4 8v4h2.6L10 15.2V4.8L6.6 8H4Z" />
      <path d="M12.8 7.4a3.6 3.6 0 0 1 0 5.2" opacity=".8" />
      <path d="M14.8 5.4a6.4 6.4 0 0 1 0 9.2" opacity=".45" />
    </>,
  );

export const IconExternal = (p: P) =>
  base(
    p,
    <>
      <path d="M11 4.2h4.8V9" />
      <path d="M15.6 4.4 9.6 10.4" />
      <path d="M14.8 11.4v2.8a1.6 1.6 0 0 1-1.6 1.6H5.8a1.6 1.6 0 0 1-1.6-1.6V6.8a1.6 1.6 0 0 1 1.6-1.6h2.8" />
    </>,
  );

export const IconShield = (p: P) =>
  base(
    p,
    <path d="M10 2.8 4.2 5.2v4.6c0 3.7 2.5 6.4 5.8 7.4 3.3-1 5.8-3.7 5.8-7.4V5.2L10 2.8Z" />,
  );

export const IconCpu = (p: P) =>
  base(
    p,
    <>
      <rect x="5.4" y="5.4" width="9.2" height="9.2" rx="1.8" />
      <rect x="8.2" y="8.2" width="3.6" height="3.6" rx="0.6" opacity=".65" />
      <path d="M8 2.8v2.6M12 2.8v2.6M8 14.6v2.6M12 14.6v2.6M2.8 8h2.6M2.8 12h2.6M14.6 8h2.6M14.6 12h2.6" />
    </>,
  );

export const IconPower = (p: P) =>
  base(
    p,
    <>
      <path d="M10 3.2v6" />
      <path d="M6.4 5.6a5.8 5.8 0 1 0 7.2 0" />
    </>,
  );

export const IconPalette = (p: P) =>
  base(
    p,
    <>
      <path d="M10 2.8a7.2 7.2 0 1 0 0 14.4c1.2 0 1.9-.7 1.9-1.6 0-.5-.2-.9-.4-1.2-.3-.4-.1-1 .5-1h1.7a3.5 3.5 0 0 0 3.5-3.5c0-3.9-3.2-7.1-7.2-7.1Z" />
      <circle cx="6.6" cy="8.4" r=".7" fill="currentColor" stroke="none" />
      <circle cx="9.2" cy="6.2" r=".7" fill="currentColor" stroke="none" />
      <circle cx="12.6" cy="6.8" r=".7" fill="currentColor" stroke="none" />
      <circle cx="14.1" cy="9.7" r=".7" fill="currentColor" stroke="none" />
    </>,
  );

export const IconRefresh = (p: P) =>
  base(
    p,
    <>
      <path d="M16.2 8.2A6.5 6.5 0 0 0 5.3 5.5L3.6 7.2" />
      <path d="M3.6 3.8v3.4H7" />
      <path d="M3.8 11.8a6.5 6.5 0 0 0 10.9 2.7l1.7-1.7" />
      <path d="M16.4 16.2v-3.4H13" />
    </>,
  );

export const IconStar = (p: P) => base(p,
  <path d="m10 2 2.5 5.1 5.6.8-4.05 3.95.96 5.58L10 14.8l-5.01 2.63.96-5.58L1.9 7.9l5.6-.8Z" />
);
