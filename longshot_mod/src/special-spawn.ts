import actors from "longshot/actors";
import game from "longshot/game";
import player from "longshot/player";
import storage from "longshot/storage";
import { after } from "longshot/time";
import { shouldRetry } from "./action-retry.ts";
import { advanceSpawnBatch } from "./spawn-batch.ts";
import { spawnActor } from "./spawn-actor.ts";
import { startCuccoRaid } from "./cucco-raid.ts";
import type { Result } from "./health.ts";
import { stableHost } from "./stable-host.ts";
import enemies from "./special-spawn-enemies.json" with { type: "json" };

type Position = NonNullable<NonNullable<ReturnType<typeof player.state>>["position"]>;
type EnemySpawn = {
    actor: string;
    count: number;
    formation: string;
    distance?: number;
};

const DARK_LINK_ROOM_FLAG = "WaterTemple_IsPlayerInDarkLinkRoom";
const DARK_LINK_START_TIMEOUT = 5_000;
const RANDOM_ENEMIES = [...Object.keys(enemies), "darklink"];
let startingDuel = false;
let saveGeneration = 0;
storage.save.loaded.on(() => { saveGeneration++; });
const randomChoices = new Map<string, string>();
const batches = new Map<string, { map: string | null; generation: number; completed: Set<number> }>();

async function spawnBatch(id: string, count: number, spawn: (index: number) => Promise<boolean>): Promise<Result> {
    const map = game.state().map;
    let batch = batches.get(id);
    if (!batch) {
        batch = { map, generation: saveGeneration, completed: new Set() };
        batches.set(id, batch);
    }
    if (batch.map !== map || batch.generation !== saveGeneration) {
        return { status: "partial", before: count, after: batch.completed.size };
    }
    return advanceSpawnBatch(batch.completed, count, spawn);
}

const wait = () => new Promise<void>(resolve => after(0.1, resolve));

async function spawnDarkLink(position: { x: number; y: number; z: number }, yaw: number): Promise<Result> {
    if (startingDuel) return { status: "unavailable", reason: "darklink_starting" };
    const map = game.state().map;
    const insideRoom = game.flags.get(DARK_LINK_ROOM_FLAG);
    if (insideRoom !== 0 && insideRoom !== 1) return { status: "unavailable" };
    if (map === "WaterTemple" && insideRoom === 0) {
        return { status: "unavailable", reason: "darklink_temple_room" };
    }

    startingDuel = true;
    let setRoomFlag = false;
    let key: string | null = null;
    let engaged = false;
    try {
        if (insideRoom === 0) {
            // Dark Link reads this encounter flag when acquiring Link. The duel continues after it clears.
            if (!game.flags.set(DARK_LINK_ROOM_FLAG, 1)) {
                return { status: "unavailable", reason: "write_not_accepted" };
            }
            setRoomFlag = true;
            await wait();
            if (game.state().map !== map || game.state().mode !== "play") return { status: "unavailable" };
        }
        key = await spawnActor({ type: ":ChallengingDarkLink", position, rotation: { yaw, pitch: 0, roll: 0 } });
        if (!key) return { status: "refused", retry: true };

        let remaining = DARK_LINK_START_TIMEOUT / 100;
        while (game.state().map === map && remaining > 0) {
            if (game.state().mode !== "play") {
                if (game.state().mode === "title") break;
                await wait();
                continue;
            }
            remaining--;
            const boss = actors.list({ key, limit: 1 })[0];
            if (!boss) break;
            if (boss.behaviour === "Drawn" || boss.behaviour?.startsWith("LockOn")) {
                engaged = true;
                return { status: "applied", reason: "darklink_duel_started" };
            }
            await wait();
        }
        return { status: "unconfirmed", reason: "darklink_not_engaged" };
    } finally {
        try {
            if (setRoomFlag) {
                // Longshot accepts flag writes only in play.
                let current = game.state();
                while (current.mode !== "play" && current.mode !== "title") {
                    await wait();
                    current = game.state();
                }
                if (current.mode === "play") game.flags.set(DARK_LINK_ROOM_FLAG, 0);
            }
            if (key && !engaged) actors.remove(key);
        } finally {
            startingDuel = false;
        }
    }
}

function enemyPlacement(enemy: EnemySpawn, position: Position, yaw: number) {
    const distance = enemy.distance ?? (enemy.count > 1 ? 3.2 : 2.5);
    return Array.from({ length: enemy.count }, (_, index) => {
        let angle = yaw;
        let radius = distance;
        switch (enemy.formation) {
            case "around":
                angle += index * 360 / enemy.count;
                break;
            case "front_back":
                angle += index * 180;
                break;
            case "triangle":
                // In the field, north is -Z and east is +X.
                angle = [180, -45, 45][index];
                break;
            case "file":
                radius += index * 1.25;
                break;
            case "front":
                if (enemy.count > 1) angle += 90 * (index / (enemy.count - 1) - 0.5);
                break;
        }
        const radians = angle * Math.PI / 180;
        return {
            position: {
                x: position.x + Math.sin(radians) * radius,
                y: position.y + 0.04,
                z: position.z + Math.cos(radians) * radius,
            },
            rotation: { yaw: angle + 180, pitch: 0, roll: 0 },
        };
    });
}

async function spawnEnemies(id: string, enemy: EnemySpawn, position: Position, yaw: number): Promise<Result> {
    const placements = enemyPlacement(enemy, position, yaw);
    return spawnBatch(id, enemy.count, async index => !!await actors.spawn({ type: enemy.actor, ...placements[index] }));
}

export async function specialSpawn(choice: string | undefined, id: string): Promise<Result> {
    if (choice === "random") {
        if (!randomChoices.has(id)) randomChoices.set(id, RANDOM_ENEMIES[Math.floor(Math.random() * RANDOM_ENEMIES.length)]);
        choice = randomChoices.get(id);
    }
    try {
        const result = await spawnChoice(choice, id);
        if (!shouldRetry(result)) {
            randomChoices.delete(id);
            batches.delete(id);
        }
        return result;
    } catch (error) {
        randomChoices.delete(id);
        batches.delete(id);
        throw error;
    }
}

async function spawnChoice(choice: string | undefined, id: string): Promise<Result> {
    if (stableHost?.contentDeferred && (choice === "cucco" || choice === "explosion" || choice === "darklink")) {
        return { status: "unavailable", reason: "spawn_content_restart" };
    }
    if (choice === "cucco") return startCuccoRaid(choice);
    const enemy = choice && Object.prototype.hasOwnProperty.call(enemies, choice)
        ? (enemies as Record<string, EnemySpawn>)[choice] : undefined;
    if (!enemy && choice !== "bomb" && choice !== "bomb rain" && choice !== "explosion" && choice !== "darklink") {
        return { status: "unsupported" };
    }
    const position = player.state()?.position;
    if (game.state().mode !== "play" || !position) return { status: "unavailable", reason: "player_unavailable" };

    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (enemy) {
        if (!link?.rotation) return { status: "unavailable", reason: "player_unavailable" };
        return spawnEnemies(id, enemy, position, link.rotation.yaw);
    }
    const yaw = (link?.rotation?.yaw ?? 0) * Math.PI / 180;
    const nearby = (distance: number, height: number, angle = yaw) => ({
        x: position.x + Math.sin(angle) * distance,
        y: position.y + height,
        z: position.z + Math.cos(angle) * distance,
    });
    if (choice === "darklink") {
        return spawnDarkLink(nearby(2.5, 0.15), (link?.rotation?.yaw ?? 0) + 180);
    }
    if (choice === "explosion") {
        const key = await spawnActor({ type: ":InstantExplosion", position: nearby(0.65, 0.2) });
        return key ? { status: "applied" } : { status: "refused", retry: true };
    }

    const positions = choice === "bomb rain"
        ? Array.from({ length: 10 }, (_, index) => nearby(1.3, 3.5, yaw + index * 2 * Math.PI / 10))
        : [nearby(0.65, 0.2)];
    return spawnBatch(id, positions.length, async index => {
        const point = positions[index];
        const key = await spawnActor({ type: "Item_Bomb", position: point });
        if (!key) return false;
        const bomb = actors.list({ key, limit: 1 })[0];
        let lit = false;
        try {
            lit = !!bomb && actors.light(bomb.actor);
            return lit;
        } finally {
            if (!lit) actors.remove(key);
        }
    });
}
