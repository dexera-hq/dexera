import { EyeIcon, ViewOffSlashIcon } from "@hugeicons/core-free-icons";

/** The eye for what is shown, struck through for what is hidden, as a toggle shows its state. */
export const visibilityIcon = (hidden: boolean) => (hidden ? ViewOffSlashIcon : EyeIcon);

/** What a visibility toggle does: "Show" what is hidden, "Hide" what is shown. */
export const visibilityAction = (hidden: boolean) => (hidden ? "Show" : "Hide");
