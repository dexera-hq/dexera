import { cookies } from "next/headers";
import { type Controls, parseControls } from "../controls";
import { type IntelligenceView, parseIntelligenceView } from "../intelligence-view";
import { type PaneId, type PaneState, parsePane } from "../panes";
import { PREFERENCE_COOKIES, type PreferenceCookie } from "../preference-cookie";
import { parseReplaySpeed } from "../replay";

const read = async (cookie: PreferenceCookie) =>
  (await cookies()).get(PREFERENCE_COOKIES[cookie])?.value;

/** A pane as its cookie left it, for the first render. */
export const servedPane = async (id: PaneId): Promise<PaneState> => parsePane(id, await read(id));

/** The control center's settings, for the first render. */
export const servedControls = async (): Promise<Controls> => parseControls(await read("controls"));

export const servedReplaySpeed = async () => parseReplaySpeed(await read("replaySpeed"));

/** The Intelligence page's tab, filters and layout, for the first render. */
export const servedIntelligenceView = async (): Promise<IntelligenceView> =>
  parseIntelligenceView(await read("intelligence"));
