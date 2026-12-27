// The board's name maker on the page: its side pane's token, which only `/v1/web`'s maker declares.
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The Work board beside a session's conversation (`~side/ruddir.work.side-board`). */
export const WorkPane = plugin("ruddir.work").sidePart<undefined>("side-board");
