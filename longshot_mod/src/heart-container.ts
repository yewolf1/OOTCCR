import actors from "longshot/actors";
import player from "longshot/player";
import type { Result } from "./health.ts";
import { spawnActor } from "./spawn-actor.ts";

const HEART_LIMIT = 80; // Longshot measures life in quarter hearts.
let spawning = false;
let container: string | null = null;

export async function giveHeartContainer(): Promise<Result> {
    const state = player.state();
    if (!state?.life || !state.position) return { status: "unavailable", reason: "player_unavailable" };
    if (state.maxLife >= HEART_LIMIT) return { status: "unavailable", reason: "heart_limit" };
    if (spawning || (container && actors.list({ key: container, limit: 1 }).length)) {
        return { status: "unavailable", reason: "heart_container_waiting" };
    }

    const { x, y, z } = state.position;
    const yaw = (actors.list({ type: "Player", limit: 1 })[0]?.rotation?.yaw ?? 0) * Math.PI / 180;
    spawning = true;
    try {
        // The native pickup updates maximum life and the save through the game's acquisition event.
        container = await spawnActor({
            type: "Obj_Heart_Container",
            position: { x: x + Math.sin(yaw) * 0.78, y: y + 0.04, z: z + Math.cos(yaw) * 0.78 },
        });
        return container ? { status: "applied", reason: "heart_container_spawned" } : { status: "refused", retry: true };
    } finally {
        spawning = false;
    }
}
