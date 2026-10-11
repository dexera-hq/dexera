// Dexera: Hugeicons stand in for the lucide-react icons Arc items import, under the same
// names, so each registry file changes only its import line. Free Hugeicons only.
import {
  Alert02Icon,
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowDown02Icon,
  ArrowLeft01Icon,
  ArrowMoveUpRightIcon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  BellIcon,
  Calendar03Icon,
  Cancel01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CommandIcon,
  ComputerIcon,
  Delete02Icon,
  File01Icon,
  Folder01Icon,
  HashtagIcon,
  InformationCircleIcon,
  Loading03Icon,
  Logout01Icon,
  Message01Icon,
  Moon02Icon,
  PencilEdit02Icon,
  PipetteIcon,
  PlusSignIcon,
  RecordIcon,
  RotateClockwiseIcon,
  Search01Icon,
  SmileIcon,
  StopIcon,
  Sun03Icon,
  SunCloud01Icon,
  Tick02Icon,
  TickDouble02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type HugeiconsIconProps } from "@hugeicons/react";

type IconProps = Omit<HugeiconsIconProps, "icon" | "size" | "width" | "height"> & {
  size?: number;
  width?: number;
  height?: number;
};

function icon(svg: HugeiconsIconProps["icon"], name: string) {
  function Icon({ size, width, height, strokeWidth = 1.75, ...props }: IconProps) {
    return (
      <HugeiconsIcon
        icon={svg}
        size={size ?? width ?? height ?? 24}
        strokeWidth={strokeWidth}
        aria-hidden="true"
        {...props}
      />
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const ArrowDown = icon(ArrowDown02Icon, "ArrowDown");
export const ArrowUp = icon(ArrowUp02Icon, "ArrowUp");
export const ArrowUpRight = icon(ArrowMoveUpRightIcon, "ArrowUpRight");
export const Bell = icon(BellIcon, "Bell");
export const CalendarDays = icon(Calendar03Icon, "CalendarDays");
export const Check = icon(Tick02Icon, "Check");
export const CheckCheck = icon(TickDouble02Icon, "CheckCheck");
export const ChevronDown = icon(ArrowDown01Icon, "ChevronDown");
export const ChevronLeft = icon(ArrowLeft01Icon, "ChevronLeft");
export const ChevronRight = icon(ArrowRight01Icon, "ChevronRight");
export const ChevronUp = icon(ArrowUp01Icon, "ChevronUp");
export const CircleCheck = icon(CheckmarkCircle02Icon, "CircleCheck");
export const CircleDot = icon(RecordIcon, "CircleDot");
export const CircleAlert = icon(AlertCircleIcon, "CircleAlert");
export const CircleX = icon(CancelCircleIcon, "CircleX");
export const Clock3 = icon(Clock01Icon, "Clock3");
export const Command = icon(CommandIcon, "Command");
export const FileText = icon(File01Icon, "FileText");
export const Folder = icon(Folder01Icon, "Folder");
export const Hash = icon(HashtagIcon, "Hash");
export const Info = icon(InformationCircleIcon, "Info");
export const LoaderCircle = icon(Loading03Icon, "LoaderCircle");
export const LogOut = icon(Logout01Icon, "LogOut");
export const MessageCircle = icon(Message01Icon, "MessageCircle");
export const Monitor = icon(ComputerIcon, "Monitor");
export const Moon = icon(Moon02Icon, "Moon");
export const Paperclip = icon(Attachment01Icon, "Paperclip");
export const Pencil = icon(PencilEdit02Icon, "Pencil");
export const Pipette = icon(PipetteIcon, "Pipette");
export const Plus = icon(PlusSignIcon, "Plus");
export const RotateCw = icon(RotateClockwiseIcon, "RotateCw");
export const Search = icon(Search01Icon, "Search");
export const SmilePlus = icon(SmileIcon, "SmilePlus");
export const Square = icon(StopIcon, "Square");
export const Sun = icon(Sun03Icon, "Sun");
export const SunMoon = icon(SunCloud01Icon, "SunMoon");
export const Trash2 = icon(Delete02Icon, "Trash2");
export const TriangleAlert = icon(Alert02Icon, "TriangleAlert");
export const X = icon(Cancel01Icon, "X");
