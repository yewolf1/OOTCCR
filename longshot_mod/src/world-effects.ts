import { text } from "longshot/files";
import game from "longshot/game";
import player from "longshot/player";
import { now } from "longshot/time";
import world from "longshot/world";
import type { Result } from "./health.ts";

type Vec3 = { x: number; y: number; z: number };
type Coordinates = [number, number, number];
type Destination = {
    key: string;
    group: string;
    label: string;
    map: string;
    child?: Coordinates;
    adult?: Coordinates;
    water?: boolean;
    random?: boolean;
    song?: boolean;
};

// Coordinates in the v4.1.0 maps, from named arrivals or walkable positions next to the relevant landmark.
let catalog: Destination[] | undefined;
let nextTravel = 0;
let travelling = false;

const distance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const sameMap = (a: string | null, b: string) => a?.replace(/_Alternative$/, "") === b;
const toPosition = ([x, y, z]: Coordinates): Vec3 => ({ x, y, z });

function reachPosition(map: string, target: Vec3 | undefined, water: boolean, changedMap: boolean,
    sameMapTravelFrom?: Vec3 | null): Promise<boolean> {
    return new Promise(resolve => {
        let readySince: number | undefined;
        let arrivedSince: number | undefined;
        let awaySince: number | undefined;
        let transitionWaitSince: number | undefined;
        let sawTransition = sameMapTravelFrom === undefined;
        let retryAt = 0;
        let moves = 0;
        let sawMap = false;
        const finish = (arrived: boolean) => {
            watch.off();
            resolve(arrived);
        };
        const watch = game.update.on(() => {
            const state = game.state();
            const time = now();
            const position = player.state()?.position;
            if (state.mode === "loading" || state.mode === "movie" ||
                (sameMapTravelFrom && position && distance(position, sameMapTravelFrom) >= 3)) sawTransition = true;
            if (!sawTransition) {
                if (state.mode === "title") { finish(false); return; }
                if (state.mode === "play") {
                    transitionWaitSince ??= time;
                    if (time - transitionWaitSince >= 30_000) { finish(false); return; }
                } else {
                    transitionWaitSince = undefined;
                }
                return;
            }
            const horizontalDistance = position && target ? Math.hypot(position.x - target.x, position.z - target.z) : Infinity;
            if (state.mode === "play" && sameMap(state.map, map)) sawMap = true;
            else if (state.mode === "title" || (state.mode === "play" && sawMap)) {
                finish(false);
                return;
            }
            if (state.mode === "play" && !sameMap(state.map, map)) {
                awaySince ??= time;
                if (time - awaySince >= 30_000) {
                    finish(false);
                    return;
                }
            } else {
                awaySince = undefined;
            }
            if (arrivedSince !== undefined) {
                if (time - arrivedSince < 1_500) return;
                if (state.mode === "play" && position && sameMap(state.map, map) && (!target || horizontalDistance < 12)) {
                    finish(true);
                    return;
                }
                // A native arrival event can reposition Link after play briefly resumes.
                arrivedSince = undefined;
                readySince = undefined;
            }
            if (!sameMap(state.map, map) || state.mode !== "play" || !position) {
                readySince = undefined;
                return;
            }
            readySince ??= time;
            if (time - readySince < (changedMap ? 2_000 : 500)) return;
            if (!target) {
                arrivedSince = time;
                return;
            }
            // The Lake Hylia passage can leave Link on the lakebed or at the surface.
            const reached = water
                ? horizontalDistance < 1 && Math.abs(position.y - target.y) < 4
                : distance(position, target) < 1;
            if (reached) {
                arrivedSince = time;
                return;
            }
            if (time >= retryAt) {
                if (moves >= 3) {
                    finish(false);
                    return;
                }
                if (player.setPosition(target)) moves++;
                retryAt = time + 1_000;
            }
        });
    });
}

export async function teleport(choice: string | undefined, byRegion = false): Promise<Result> {
    const current = game.state();
    if (current.mode !== "play") return { status: "unavailable" };
    if (!choice) return { status: "unsupported" };
    if (travelling || now() < nextTravel) return { status: "unavailable", reason: "teleport_cooldown" };

    const age = current.age === "adult" ? "adult" : "child";
    const destinations = world.destinations();
    const mapForAge = (map: string) => destinations.find(entry => entry.child === map || entry.adult === map)?.[age];
    travelling = true;
    try {
        let spot: Destination | undefined;
        let target: Vec3 | undefined;
        if (!byRegion) {
            catalog ??= JSON.parse(await text("src/teleport-destinations.json")) as Destination[];
            if (choice === "random") {
                const position = player.state()?.position;
                const randomPool = catalog.filter(entry => {
                    const map = mapForAge(entry.map);
                    const coordinates = entry[age];
                    return entry.random !== false && map && coordinates &&
                        (!sameMap(current.map, map) || !position || distance(position, toPosition(coordinates)) >= 3);
                });
                spot = randomPool[Math.floor(Math.random() * randomPool.length)];
            } else {
                spot = catalog.find(entry => entry.key === choice);
            }
            if (!spot) return { status: "unsupported" };
            const coordinates = spot[age];
            if (!coordinates) return { status: "unavailable", reason: "teleport_age" };
            target = toPosition(coordinates);
        }

        const map = spot?.map ?? choice;
        const targetMap = mapForAge(map);
        if (!targetMap) return { status: "unsupported" };
        const changedMap = !sameMap(current.map, targetMap);
        let sameMapTravelFrom: Vec3 | null | undefined;
        if (!target || changedMap) {
            const arrival = await world.travel(map);
            if (!arrival.done) {
                const why = arrival.why ?? undefined;
                const retry = !!why && (why.includes("not taken") || why.includes("did not take"));
                return { status: "unavailable", reason: why, ...(retry && { retry: true }) };
            }
            if (!target && !changedMap) sameMapTravelFrom = player.state()?.position ?? null;
        }
        if (!await reachPosition(targetMap, target, spot?.water === true, changedMap, sameMapTravelFrom)) {
            return { status: "unconfirmed", reason: "teleport_arrival_unconfirmed" };
        }
        nextTravel = now() + 10_000;
        const destination = spot && (spot.song ? spot.label : `${spot.group} · ${spot.label}`);
        return { status: "applied", destination };
    } finally {
        travelling = false;
    }
}

