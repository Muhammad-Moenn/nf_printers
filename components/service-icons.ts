import {
  Archive,
  BookOpen,
  CalendarDays,
  FileText,
  Image as ImageIcon,
  Layers,
  NotebookPen,
  Printer,
  Receipt,
  Scissors,
  ShieldCheck,
  Sticker,
  type LucideIcon,
} from "lucide-react";

export const serviceIconByName: Record<string, LucideIcon> = {
  notebookPen: NotebookPen,
  bookOpen: BookOpen,
  layers: Layers,
  fileText: FileText,
  archive: Archive,
  printer: Printer,
  image: ImageIcon,
  receipt: Receipt,
  sticker: Sticker,
  calendarDays: CalendarDays,
  shieldCheck: ShieldCheck,
  scissors: Scissors,
};

export function resolveServiceIcon(icon?: unknown, iconName?: string): LucideIcon {
  const key = iconName ?? (typeof icon === "string" ? icon : undefined);
  return key ? (serviceIconByName[key] ?? Printer) : Printer;
}
