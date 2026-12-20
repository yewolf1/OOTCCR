import { version } from "longshot";
import game from "longshot/game";
import player from "longshot/player";
import storage from "longshot/storage";
import { every } from "longshot/time";
import type { Effect } from "./effects.ts";
import type { Result } from "./health.ts";
import { isStable as stable, requestStableWrite, stableHost as host, stableHostReady as hostReady } from "./stable-host.ts";

const SAVE_KEY = "heart-capacity";
const RECOVERY_KEY = stable ? "heart-capacity-stable-saves" : "heart-capacity-saves";
const HEART = 4;
const MAXIMUM = 20 * HEART;
const DURATION = 60_000;
const supported = stable || version.longshot === "nightly-1542-8517336a";
let writing = false;
let saveGeneration = 0;

type TemporaryHeart = { delta: number; expiresAt: number };
type Capacity = { applied: number; effects: TemporaryHeart[] };
type SavedHearts = { savedAt: number | string; base: number; effects: TemporaryHeart[] };

let knownSlots: Map<number, number | string> | undefined;
let capacityAtSave: Omit<SavedHearts, "savedAt"> | null = null;
let checkLoadedSlot = true;

if (supported) storage.save.loaded.on(() => {
    saveGeneration++;
    knownSlots = undefined;
    capacityAtSave = null;
    checkLoadedSlot = true;
});

function savedCapacity(): Capacity | null {
    return storage.save.get(SAVE_KEY) as Capacity | null;
}

const maximum = () => player.state()?.maxLife;
const bounded = (value: number) => Math.max(HEART, Math.min(MAXIMUM, value));
const targetFor = (base: number, effects: TemporaryHeart[]) =>
    bounded(base + effects.reduce((total, effect) => total + effect.delta, 0));

function recoveryRecords(): Record<number, SavedHearts> {
    return (storage.profile.get(RECOVERY_KEY) ?? {}) as Record<number, SavedHearts>;
}

function slotTimes(): Map<number, number | string> {
    if (stable) return new Map(Object.entries(host?.slots ?? {}).map(([slot, time]) => [Number(slot), time]));
    return new Map(storage.saves.slots().map(({ slot, savedAt }) => [slot, savedAt]));
}

// Some manual saves in this nightly omit storage.save. Record their published slots separately.
export function trackHeartSaves() {
    if (!knownSlots) return;
    const snapshot = savedCapacity();
    const before = maximum();
    if (before && game.state().mode === "play") {
        if (snapshot) {
            capacityAtSave = { base: bounded(before - snapshot.applied), effects: snapshot.effects };
        } else if (capacityAtSave?.effects.length === 0) {
            capacityAtSave = { base: before, effects: [] };
        }
    }

    const current = slotTimes();
    const records = recoveryRecords();
    let changed = false;
    for (const [slot, savedAt] of current) {
        if (knownSlots.get(slot) === savedAt) continue;
        if (capacityAtSave) {
            records[slot] = { savedAt, ...capacityAtSave };
            changed = true;
        } else if (records[slot]) {
            delete records[slot];
            changed = true;
        }
    }
    if (changed) storage.profile.set(RECOVERY_KEY, records);
    knownSlots = current;
}

function recoverLoadedSlot(before: number): boolean {
    if (!checkLoadedSlot) return false;
    const folder = storage.save.slot();
    if (folder == null) {
        checkLoadedSlot = false;
        return false;
    }
    // storage.save gives the folder number, while storage.saves lists the normal-quest index.
    const slot = stable || folder < 6 ? folder : folder / 2;
    const records = recoveryRecords();
    const identity = slotTimes().get(slot);
    let recorded = records[slot];
    if (stable && recorded?.savedAt !== identity && typeof identity === "string" && !identity.startsWith("slot:")) {
        const matches = Object.values(records).filter(entry => entry.savedAt === identity);
        if (matches.length === 1) [recorded] = matches;
    }
    if (!recorded || identity !== recorded.savedAt) {
        checkLoadedSlot = false;
        return false;
    }
    const active = recorded.effects.filter(effect => effect.expiresAt > Date.now());
    const result = writeCapacity(before, recorded.base, active);
    if (result instanceof Promise) {
        const generation = saveGeneration;
        result.then(value => { if (saveGeneration === generation && value.status === "applied") checkLoadedSlot = false; });
        return true;
    }
    const restored = "read" in result || result.status === "applied";
    checkLoadedSlot = !restored;
    return restored;
}

function commitCapacity(target: number, base: number, effects: TemporaryHeart[]): void {
    knownSlots ??= slotTimes();
    capacityAtSave = { base, effects };
    if (effects.length) {
        storage.save.set(SAVE_KEY, { applied: target - base, effects });
    } else {
        storage.save.remove(SAVE_KEY);
    }
}

function writeStable(before: number, target: number, base: number, effects: TemporaryHeart[]): Promise<Result> {
    const generation = saveGeneration;
    writing = true;
    const { id, expiresAt } = requestStableWrite("HEART", { before, target });
    return new Promise(resolve => {
        const watch = every(0.1, () => {
            const response = host?.response;
            const sameSave = saveGeneration === generation;
            const applied = sameSave && response?.id === id && response.applied && maximum() === target;
            if (!applied && sameSave && Date.now() < expiresAt + 1_000 &&
                (response?.id !== id || response.applied)) return;
            watch.off();
            writing = false;
            if (applied) commitCapacity(target, base, effects);
            resolve(applied ? { status: "applied", before, after: target } : { status: "unconfirmed" });
        });
    });
}

function writeCapacity(before: number, base: number, effects: TemporaryHeart[]): Effect {
    trackHeartSaves();
    const target = targetFor(base, effects);
    if (stable && target !== before) {
        if (!hostReady() || writing) return { status: "unavailable", reason: "inventory_change_pending" };
        knownSlots ??= slotTimes();
        return writeStable(before, target, base, effects);
    }
    if (target !== before && !player.set({ maxLife: target })) return { status: "unavailable", retry: true };
    commitCapacity(target, base, effects);
    return target === before
        ? { status: "applied", before, after: target }
        : { result: { status: "pending", before }, read: maximum, target };
}

export function changeHeartCapacity(choice: string | undefined, permanent: boolean): Effect {
    if (!supported) return { status: "unavailable", reason: "heart_capacity_build" };
    if (stable && (!hostReady() || writing)) return { status: "unavailable", reason: "inventory_change_pending" };
    const state = player.state();
    if (!state?.life || !state.maxLife) return { status: "unavailable" };

    const snapshot = savedCapacity();
    const effects = snapshot?.effects ?? [];
    // Infer the base from the actual gauge so a heart acquired in play survives expiry.
    const before = state.maxLife;
    const base = bounded(before - (snapshot?.applied ?? 0));
    if (permanent) {
        if (base === HEART) return { status: "unavailable", reason: "last_heart" };
        return writeCapacity(before, base - HEART, effects);
    }
    if (choice !== "+1" && choice !== "-1") return { status: "invalid_input" };
    const delta = choice === "+1" ? HEART : -HEART;
    if (before + delta < HEART) return { status: "unavailable", reason: "last_heart" };
    if (before + delta > MAXIMUM) return { status: "unavailable", reason: "heart_limit" };
    return writeCapacity(before, base, [...effects, { delta, expiresAt: Date.now() + DURATION }]);
}

export function expireHeartCapacity(): boolean {
    if (!supported || game.state().mode !== "play") return false;
    if (stable && !hostReady()) return false;
    if (writing) return true;
    const state = player.state();
    if (!state?.life || !state.maxLife) return false;
    if (recoverLoadedSlot(state.maxLife)) return true;
    const snapshot = savedCapacity();
    if (!snapshot) return false;
    const now = Date.now();
    const active = snapshot.effects.filter(effect => effect.expiresAt > now);
    if (active.length === snapshot.effects.length) return false;
    writeCapacity(state.maxLife, bounded(state.maxLife - snapshot.applied), active);
    return true;
}
