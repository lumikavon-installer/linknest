import {
  BookOpen,
  BriefcaseBusiness,
  Code2,
  Compass,
  FileText,
  Folder,
  Globe,
  GraduationCap,
  Heart,
  House,
  LayoutDashboard,
  Palette,
  Rocket,
  Sparkles,
  Wrench,
  Github,
  Layers,
  Coffee,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
const iconMap: Record<string, LucideIcon> = {
  briefcase: BriefcaseBusiness,
  work: BriefcaseBusiness,
  dashboard: LayoutDashboard,
  sparkles: Sparkles,
  ai: Sparkles,
  palette: Palette,
  design: Palette,
  code: Code2,
  "code-2": Code2,
  book: BookOpen,
  "book-open": BookOpen,
  learning: GraduationCap,
  graduation: GraduationCap,
  heart: Heart,
  home: House,
  life: Coffee,
  coffee: Coffee,
  globe: Globe,
  folder: Folder,
  compass: Compass,
  tools: Wrench,
  wrench: Wrench,
  rocket: Rocket,
  layers: Layers,
};
export const CATEGORY_ICONS = [
  "briefcase",
  "sparkles",
  "palette",
  "code",
  "book",
  "coffee",
  "globe",
  "folder",
  "heart",
  "compass",
  "tools",
  "rocket",
];
export const COLORS = [
  "#16755b",
  "#4f71cf",
  "#9b61c4",
  "#d27b45",
  "#c95c79",
  "#4d8f9c",
  "#555e6c",
  "#b08a34",
];
export function CategoryIcon({
  name,
  size = 18,
}: {
  name: string;
  size?: number;
}) {
  const Icon = iconMap[name] || Folder;
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" />;
}
export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
        <rect x="3" y="4" width="9" height="20" rx="2" fill="currentColor" />
        <rect x="16" y="4" width="9" height="8" rx="2" fill="currentColor" />
        <rect x="16" y="16" width="9" height="8" rx="2" fill="currentColor" />
      </svg>
    </span>
  );
}
export function WebsiteLogo({
  icon,
  title,
  color,
}: {
  icon: string;
  title: string;
  color: string;
}) {
  let mark;
  const key = icon.toLowerCase();
  if (key.includes("github")) mark = <Github size={25} />;
  else if (key.includes("figma"))
    mark = (
      <svg viewBox="0 0 24 32" width="22" height="28" aria-hidden="true">
        <path
          fill="#f24e1e"
          d="M4 0a6 6 0 0 0 0 12h6V0z"
          transform="translate(2)"
        />
        <path fill="#ff7262" d="M12 0h6a6 6 0 0 1 0 12h-6z" />
        <path fill="#a259ff" d="M6 12a6 6 0 0 0 0 12h6V12z" />
        <circle cx="18" cy="18" r="6" fill="#1abcfe" />
        <path fill="#0acf83" d="M6 24a6 6 0 1 0 6 6v-6z" />
      </svg>
    );
  else if (key.includes("notion"))
    mark = (
      <span
        style={{
          fontFamily: "Georgia,serif",
          fontSize: 29,
          fontWeight: 700,
          color: "#232a31",
        }}
      >
        N
      </span>
    );
  else if (key.includes("vercel"))
    mark = (
      <svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true">
        <path d="M12 3 23 22H1Z" fill="currentColor" />
      </svg>
    );
  else if (key.includes("linear"))
    mark = (
      <svg viewBox="0 0 24 24" width="27" height="27" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="currentColor" />
        <path
          d="m3 9 12 12M3 13l8 8M5 5l16 16M2 17l5 5"
          stroke="white"
          strokeWidth="1.5"
        />
      </svg>
    );
  else if (key.includes("feishu") || key.includes("lark"))
    mark = (
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
        <path d="m4 4 12 9 12-5-8 12L9 15Z" fill="#32c4c1" />
        <path d="m9 15 11 5 8 8-15-3Z" fill="#367bf5" />
      </svg>
    );
  else if (key.includes("doc") || key.includes("file"))
    mark = <FileText size={24} />;
  else if (key.includes("spark") || key.includes("chatgpt"))
    mark = <Sparkles size={24} />;
  else if (key.includes("code")) mark = <Code2 size={24} />;
  else mark = <span>{(icon.length <= 3 ? icon : title).slice(0, 2)}</span>;
  return (
    <span
      className="site-icon"
      style={
        {
          "--site-color": color,
          // Keep the brand hue while guaranteeing readable contrast against
          // the tinted background in both light and dark themes.
          color: `color-mix(in srgb, ${color} 58%, var(--text-strong))`,
          backgroundColor: key.includes("notion") ? "#f6f6f6" : `${color}12`,
        } as CSSProperties
      }
    >
      {mark}
    </span>
  );
}
