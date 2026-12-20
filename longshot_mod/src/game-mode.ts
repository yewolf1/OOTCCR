import { has, type GameMode } from "longshot";
import game from "longshot/game";

let menuPaused = false;

if (has("game.paused")) {
    game.paused.on(({ paused }) => { menuPaused = paused; });
}

export function gameMode(): GameMode {
    const state = game.state();
    // Older Longshot builds report title when Link has not updated for 90 seconds.
    // Keep using the pause-manager signal while the game stays paused.
    return state.mode === "title" && menuPaused && !state.loading ? "paused" : state.mode;
}
