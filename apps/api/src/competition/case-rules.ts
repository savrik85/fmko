/** Druhy případů: co se stane po povolení, co platí po lhůtě a co se klubu napíše. */

import { OLDER_PLAYERS_RULE } from "../services/u21-older-players";
import type { CaseRules } from "./cases";

export const CASE_RULES: CaseRules = { u21_older_players: OLDER_PLAYERS_RULE };
