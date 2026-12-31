import React from "react";
import {
  Activity as ActivityIcon,
  AlertTriangle as AlertTriangleIcon,
  BookOpen as BookOpenIcon,
  CheckCircle2 as CheckCircle2Icon,
  ChevronDown as ChevronDownIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Database as DatabaseIcon,
  Download as DownloadIcon,
  ExternalLink as ExternalLinkIcon,
  Eye as EyeIcon,
  EyeOff as EyeOffIcon,
  Globe as GlobeIcon,
  HelpCircle as HelpCircleIcon,
  History as HistoryIcon,
  Key as KeyIcon,
  Play as PlayIcon,
  RotateCcw as RotateCcwIcon,
  Save as SaveIcon,
  Search as SearchIcon,
  Settings as SettingsIcon,
  ShieldCheck as ShieldCheckIcon,
  Sparkles as SparklesIcon,
  Target as TargetIcon,
  Trophy as TrophyIcon,
  WifiOff as WifiOffIcon,
  XCircle as XCircleIcon,
  Zap as ZapIcon,
  type LucideProps,
} from "lucide-react";

/**
 * Every icon in this app sits beside visible text or inside a control with its own accessible name, so icons
 * are hidden from assistive technology by default. Pass `aria-hidden={false}` with a label to opt out.
 */
const decorative = (Icon: React.ComponentType<LucideProps>, name: string): React.FC<LucideProps> => {
  const DecorativeIcon: React.FC<LucideProps> = (props) => <Icon aria-hidden="true" {...props} />;
  DecorativeIcon.displayName = name;
  return DecorativeIcon;
};

export const Activity = decorative(ActivityIcon, "Activity");
export const AlertTriangle = decorative(AlertTriangleIcon, "AlertTriangle");
export const BookOpen = decorative(BookOpenIcon, "BookOpen");
export const CheckCircle2 = decorative(CheckCircle2Icon, "CheckCircle2");
export const ChevronDown = decorative(ChevronDownIcon, "ChevronDown");
export const ChevronLeft = decorative(ChevronLeftIcon, "ChevronLeft");
export const ChevronRight = decorative(ChevronRightIcon, "ChevronRight");
export const Database = decorative(DatabaseIcon, "Database");
export const Download = decorative(DownloadIcon, "Download");
export const ExternalLink = decorative(ExternalLinkIcon, "ExternalLink");
export const Eye = decorative(EyeIcon, "Eye");
export const EyeOff = decorative(EyeOffIcon, "EyeOff");
export const Globe = decorative(GlobeIcon, "Globe");
export const HelpCircle = decorative(HelpCircleIcon, "HelpCircle");
export const History = decorative(HistoryIcon, "History");
export const Key = decorative(KeyIcon, "Key");
export const Play = decorative(PlayIcon, "Play");
export const RotateCcw = decorative(RotateCcwIcon, "RotateCcw");
export const Save = decorative(SaveIcon, "Save");
export const Search = decorative(SearchIcon, "Search");
export const Settings = decorative(SettingsIcon, "Settings");
export const ShieldCheck = decorative(ShieldCheckIcon, "ShieldCheck");
export const Sparkles = decorative(SparklesIcon, "Sparkles");
export const Target = decorative(TargetIcon, "Target");
export const Trophy = decorative(TrophyIcon, "Trophy");
export const WifiOff = decorative(WifiOffIcon, "WifiOff");
export const XCircle = decorative(XCircleIcon, "XCircle");
export const Zap = decorative(ZapIcon, "Zap");
