import actors from "longshot/actors";
import game from "longshot/game";
import player from "longshot/player";
import { after, now } from "longshot/time";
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
            if (!game.flags.set(DARK_LINK_ROOM_FLAG, 1)) return { status: "refused" };
            setRoomFlag = true;
            await wait();
            if (game.state().map !== map || game.state().mode !== "play") return { status: "unavailable" };
        }
        key = await actors.spawn({ type: ":ChallengingDarkLink", position, rotation: { yaw, pitch: 0, roll: 0 } });
        if (!key) return { status: "refused" };

        const deadline = now() + DARK_LINK_START_TIMEOUT;
        while (game.state().map === map && now() < deadline) {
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

async function spawnEnemies(enemy: EnemySpawn, position: Position, yaw: number): Promise<Result> {
    const spawned = await Promise.allSettled(enemyPlacement(enemy, position, yaw).map(async (placement) =>
        actors.spawn({ type: enemy.actor, ...placement })
    ));
    const count = spawned.filter(result => result.status === "fulfilled" && result.value).length;
    return {
        status: count === enemy.count ? "applied" : count > 0 ? "partial" : "refused",
        before: enemy.count,
        after: count,
    };
}

export async function specialSpawn(choice: string | undefined): Promise<Result> {
    if (choice === "random") choice = RANDOM_ENEMIES[Math.floor(Math.random() * RANDOM_ENEMIES.length)];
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
    if (game.state().mode !== "play" || !position) return { status: "unavailable" };

    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (enemy) {
        if (!link?.rotation) return { status: "unavailable", reason: "player_unavailable" };
        return spawnEnemies(enemy, position, link.rotation.yaw);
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
        const key = await actors.spawn({ type: ":InstantExplosion", position: nearby(0.65, 0.2) });
        return { status: key ? "applied" : "refused" };
    }

    const positions = choice === "bomb rain"
        ? Array.from({ length: 10 }, (_, index) => nearby(1.3, 3.5, yaw + index * 2 * Math.PI / 10))
        : [nearby(0.65, 0.2)];
    const spawned = await Promise.allSettled(positions.map(async point => {
        const key = await actors.spawn({ type: "Item_Bomb", position: point });
        if (!key) return false;
        const bomb = actors.list({ key, limit: 1 })[0];
        let lit = false;
        try {
            lit = !!bomb && actors.light(bomb.actor);
            return lit;
        } finally {
            if (!lit) actors.remove(key);
        }
    }));
    const count = spawned.filter(result => result.status === "fulfilled" && result.value).length;
    if (count === positions.length) return { status: "applied" };
    return count ? { status: "partial", before: positions.length, after: count } : { status: "refused" };
}
