import { cookies } from "next/headers";
import { type Controls, parseControls } from "../controls";
import { type PaneId, type PaneState, parsePane } from "../panes";
import { PREFERENCE_COOKIES, type PreferenceCookie } from "../preference-cookie";

const read = async (cookie: PreferenceCookie) =>
  (await cookies()).get(PREFERENCE_COOKIES[cookie])?.value;

/** A pane as its cookie left it, for the first render. */
export const servedPane = async (id: PaneId): Promise<PaneState> => parsePane(id, await read(id));

/** The control center's settings, for the first render. */
export const servedControls = async (): Promise<Controls> => parseControls(await read("controls"));
