import actors from "longshot/actors";
import game from "longshot/game";
import { info } from "longshot/log";
import player from "longshot/player";
import { now } from "longshot/time";
import type { Result } from "./health.ts";
import { spawnActor } from "./spawn-actor.ts";

const WAVE_DURATION = 2_500;
const WAVE_INTERVAL = 350;
const SPAWN_RETRY_INTERVAL = 1_000;
const FLIGHT_DURATION = 700;
const BIRDS_PER_WAVE = 6;

type Position = NonNullable<NonNullable<ReturnType<typeof player.state>>["position"]>;
type Actor = ReturnType<typeof actors.list>[number]["actor"];
type Flight = { actor: Actor; until: number };
type Wave = { map: string; mother?: string; endsAt: number; birds: number };

let raidActive = false;

export async function startCuccoRaid(choice: string | undefined): Promise<Result> {
    if (choice !== "cucco") return { status: "unsupported" };
    if (raidActive) return { status: "unavailable", reason: "cucco_raid_active" };
    const state = game.state();
    const link = player.state();
    if (state.mode !== "play" || !state.map || !link?.life || !link.position) {
        return { status: "unavailable", reason: "player_unavailable" };
    }

    raidActive = true;
    const flights = new Map<string, Flight>();
    let active = true;
    let wave: Wave | undefined;
    let nextWaveAt = Infinity;
    let waveCount = 0;
    let birdCount = 0;

    function stop(reason: "defeat" | "left_game" | "spawn_failed") {
        if (!active) return;
        active = false;
        raidActive = false;
        spawned.off();
        defeated.off();
        loading.off();
        update.off();
        if (wave?.mother) actors.remove(wave.mother);
        flights.clear();
        info("OOTCCR_CUCCO " + JSON.stringify({ reason, waves: waveCount, birds: birdCount }));
    }

    async function launchWave(map: string, position: Position): Promise<boolean> {
        const next: Wave = { map, endsAt: Infinity, birds: 0 };
        wave = next;
        nextWaveAt = Infinity;
        let key: string | null;
        try {
            key = await spawnActor({
                type: ":RaidingCucco",
                position: { x: position.x + 0.85, y: position.y + 0.15, z: position.z + 0.18 },
            });
        } catch (error) {
            stop("spawn_failed");
            throw error;
        }
        if (!active || wave !== next) {
            if (key) actors.remove(key);
            return active;
        }
        if (!key) {
            if (waveCount || game.state().mode !== "play") {
                wave = undefined;
                nextWaveAt = now() + SPAWN_RETRY_INTERVAL;
                return true;
            }
            stop("spawn_failed");
            return false;
        }
        next.mother = key;
        next.endsAt = now() + WAVE_DURATION;
        waveCount++;
        return true;
    }

    // The native raid creates its birds near the map origin. Redirect only the
    // newly created flock birds during our wave and keep their native attacks.
    const spawned = actors.spawned.on(event => {
        if (event.file !== "Animal_FlockCucco" || !wave || wave.birds >= BIRDS_PER_WAVE) return;
        const position = player.state()?.position;
        const current = game.state();
        if (current.map !== wave.map || current.mode !== "play" || !position) return;
        wave.birds++;
        const angle = ++birdCount * 1.7;
        const x = Math.cos(angle), z = Math.sin(angle);
        actors.setPosition(event.actor, { x: position.x + x * 2.5, y: position.y + 0.85, z: position.z + z * 2.5 });
        actors.setVelocity(event.actor, { x: -x * 13, y: 0, z: -z * 13 });
        actors.setRotation(event.actor, { yaw: Math.atan2(-x, -z) * 180 / Math.PI, pitch: 0, roll: 0 });
        flights.set(event.key, { actor: event.actor, until: now() + FLIGHT_DURATION });
    });

    const defeated = actors.died.on(event => {
        if (event.type === "Player") stop("defeat");
    });
    const loading = game.mapLoading.on(() => {
        if (wave?.mother) actors.remove(wave.mother);
        wave = undefined;
        flights.clear();
        nextWaveAt = now() + WAVE_INTERVAL;
    });
    const update = game.update.on(() => {
        const current = game.state();
        if (current.mode === "title") {
            stop("left_game");
            return;
        }
        const playerState = player.state();
        if (playerState?.life === 0) {
            stop("defeat");
            return;
        }
        const position = playerState?.position;
        if (current.mode !== "play" || !current.map || !position) return;
        if (wave && current.map !== wave.map) return;

        const time = now();
        for (const [key, flight] of flights) {
            if (time > flight.until) {
                flights.delete(key);
                continue;
            }
            const from = actors.info(flight.actor)?.position;
            if (!from) continue;
            const x = position.x - from.x, y = position.y + 0.75 - from.y, z = position.z - from.z;
            const distance = Math.hypot(x, y, z);
            if (distance < 0.15 || distance > 25) continue;
            actors.setVelocity(flight.actor, { x: x * 12 / distance, y: y * 12 / distance, z: z * 12 / distance });
        }
        if (wave && time >= wave.endsAt) {
            if (wave.mother) actors.remove(wave.mother);
            wave = undefined;
            nextWaveAt = time + WAVE_INTERVAL;
        }
        if (time >= nextWaveAt) void launchWave(current.map, position).catch(() => undefined);
    });

    return await launchWave(state.map, link.position)
        ? { status: "applied", reason: "cucco_raid_started" }
        : { status: "refused", retry: true };
}
