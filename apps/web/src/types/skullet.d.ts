import "react";

declare module "react" {
  interface HTMLAttributes<T> {
    /** Skullet draws the element as one block. */
    "skullet-block"?: "";
  }
}
