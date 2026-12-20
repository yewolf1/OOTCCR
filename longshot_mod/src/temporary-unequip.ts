import { has, type Actor } from "longshot";
import actors from "longshot/actors";
import game from "longshot/game";
import input from "longshot/input";
import items from "longshot/items";
import storage from "longshot/storage";
import { every } from "longshot/time";
import type { Result } from "./health.ts";
import { isStable, requestStableWrite, stableHost, stableHostReady } from "./stable-host.ts";

const DURATION_MS = 10_000;
const SAVE_KEY = "temporary-unequip";
const RECOVERY_KEY = isStable ? "temporary-unequip-stable-saves" : "temporary-unequip-saves";
const SLOTS = {
    weapon: "PlayerStatus.EquipWeapon",
    accessory: "PlayerStatus.EquipHeadArmor",
    boots: "PlayerStatus.EquipBoot",
} as const;
type Slot = keyof typeof SLOTS;
const slots = Object.keys(SLOTS) as Slot[];
const wornFlags = { accessory: "PlayerStatus.IsActiveHeadArmor", boots: "PlayerStatus.IsActiveBoot" };
const wornButtons = { accessory: "dpadUp", boots: "dpadDown" } as const;
type Age = "child" | "adult";
type Assignment = { slot: Slot; item: string; worn: boolean };
type Snapshot = { age: Age; expiresAt: number; assignments: Assignment[] };
type Recovery = { savedAt: number | string; snapshots: Snapshot[] };

const snapshots = new Map<Age, Snapshot>();
let filter: ReturnType<typeof input.pad.intercept> | undefined;
let knownSlots: Map<number, number | string> | undefined;
let stableWrite = false;
let recoverStableSave = true;
let saveGeneration = 0;
let wearButton: "dpadUp" | "dpadDown" | undefined;
const hiddenWeapons = new Map<string, Actor>();

function slotTimes(): Map<number, number | string> | undefined {
    if (isStable) return stableHost && new Map(Object.entries(stableHost.slots).map(([slot, time]) => [Number(slot), time]));
    if (typeof storage.saves.slots !== "function") return;
    return new Map(storage.saves.slots().map(({ slot, savedAt }) => [slot, savedAt]));
}

function records(): Record<number, Recovery> {
    return (storage.profile.get(RECOVERY_KEY) ?? {}) as Record<number, Recovery>;
}

function load() {
    if (!isStable && !has("items.clearEquipment")) return;
    saveGeneration++;
    hiddenWeapons.clear();
    snapshots.clear();
    const saved = storage.save.get(SAVE_KEY) as Snapshot[] | null;
    const folder = storage.save.slot();
    knownSlots = folder != null ? slotTimes() : undefined;
    recoverStableSave = isStable;
    const slot = folder == null ? undefined : isStable || folder < 6 ? folder : folder / 2;
    const record = slot === undefined ? undefined : records()[slot];
    const restored = slot !== undefined && record && knownSlots?.get(slot) === record.savedAt
        ? record.snapshots
        : saved ?? [];
    for (const snapshot of restored) snapshots.set(snapshot.age, snapshot);
    if (snapshots.size) ensureFilter();
}

function persist() {
    if (snapshots.size) storage.save.set(SAVE_KEY, [...snapshots.values()]);
    else storage.save.remove(SAVE_KEY);
}

function trackSaves() {
    if (!knownSlots || !snapshots.size) return;
    const current = slotTimes();
    if (!current) return;
    const previous = knownSlots;
    knownSlots = current;
    const changed = [...current].filter(([slot, time]) => previous.get(slot) !== time);
    if (!changed.length) return;
    const journal = records();
    for (const [slot, savedAt] of changed) journal[slot] = { savedAt, snapshots: [...snapshots.values()] };
    storage.profile.set(RECOVERY_KEY, journal);
}

storage.save.loaded.on(load);
load();

function ensureFilter() {
    filter ??= input.pad.intercept(draft => {
        const until = Math.max(snapshots.get("child")?.expiresAt ?? 0, snapshots.get("adult")?.expiresAt ?? 0);
        if (game.state().mode === "play" && Date.now() < until) {
            draft.buttons = { ...draft.buttons, zr: false, dpadLeft: false };
            if (isStable) {
                draft.buttons = { ...draft.buttons, b: false,
                    dpadUp: wearButton === "dpadUp" && draft.buttons.dpadUp,
                    dpadDown: wearButton === "dpadDown" && draft.buttons.dpadDown };
            }
        }
    });
}

function showWeapons() {
    for (const [key, actor] of hiddenWeapons) {
        if (!actors.alive(actor) || actors.info(actor)?.visible === true) hiddenWeapons.delete(key);
        else actors.setVisible(actor, true);
    }
}

function hideWeapon(item: string) {
    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (!item || !link?.position) return;
    const candidates = actors.list({ type: item, near: { position: link.position, within: 2 }, limit: 2 });
    if (candidates.length !== 1) return;
    const [weapon] = candidates;
    if (weapon.visible === true && actors.setVisible(weapon.actor, false)) hiddenWeapons.set(weapon.key, weapon.actor);
}

async function setWorn(slot: keyof typeof wornFlags, worn: boolean, sameContext: () => boolean): Promise<boolean> {
    const flag = wornFlags[slot];
    if (game.flags.get(flag) === Number(worn)) return true;
    wearButton = wornButtons[slot];
    try {
        input.press(wearButton, { seconds: 0.1 });
        return await new Promise(resolve => {
            const deadline = Date.now() + 1000;
            const timer = every(0.05, () => {
                const applied = sameContext() && game.flags.get(flag) === Number(worn);
                if (!applied && sameContext() && Date.now() < deadline) return;
                timer.off();
                resolve(applied);
            });
        });
    } finally {
        wearButton = undefined;
    }
}

function readStable(): Assignment[] | undefined {
    const result: Assignment[] = [];
    for (const slot of slots) {
        const item = game.flags.text(SLOTS[slot]);
        const worn = slot === "weapon" ? 0 : game.flags.get(wornFlags[slot]);
        if (item == null || worn == null) return;
        result.push({ slot, item, worn: worn === 1 });
    }
    return result;
}

async function setStable(before: Assignment[], target: Assignment[]): Promise<boolean> {
    if (stableWrite || !stableHostReady()) return false;
    const generation = saveGeneration;
    const age = game.state().age;
    stableWrite = true;
    try {
        const sameContext = () => generation === saveGeneration && game.state().age === age && game.state().mode === "play";
        if (!sameContext()) return false;
        for (const { slot, worn } of target) {
            if (slot !== "weapon" && !worn && !await setWorn(slot, false, sameContext)) return false;
        }
        const from = before.map(x => x.item);
        const to = target.map(x => x.item);
        if (from.some((item, index) => item !== to[index])) {
            const { id, expiresAt } = requestStableWrite("EQUIPMENT", { before: from, target: to });
            const applied = await new Promise<boolean>(resolve => {
                const watch = every(0.1, () => {
                    const reply = stableHost?.equipmentResponse;
                    if (reply?.id !== id && Date.now() < expiresAt + 500 && sameContext()) return;
                    watch.off();
                    resolve(sameContext() && reply?.id === id && reply.applied);
                });
            });
            if (!applied) return false;
        }
        if (!sameContext()) return false;
        for (const { slot, worn } of target) {
            if (slot !== "weapon" && worn && !await setWorn(slot, true, sameContext)) return false;
        }
        return await new Promise(resolve => game.after(0, () => {
            const actual = sameContext() && readStable();
            resolve(!!actual && actual.every((value, i) => value.item === target[i].item && value.worn === target[i].worn));
        }));
    } finally {
        stableWrite = false;
    }
}

function restore({ slot, item, worn }: Assignment): boolean {
    if (!item) return items.clearEquipment(slot);
    // Another reward may have removed the item from the pouch during these ten seconds.
    const eligible = items.equipmentEligible(slot, item);
    if (eligible !== true) return eligible === false;
    if (!items.setEquipment(slot, item)) return false;
    return slot === "weapon" || items.setEquipmentWorn(slot, worn);
}

export function updateUnequip(): void {
    if (isStable && game.state().mode === "play") {
        const age = game.state().age;
        const snapshot = age && snapshots.get(age);
        if (snapshot && Date.now() < snapshot.expiresAt) hideWeapon(snapshot.assignments[0].item);
        else if (hiddenWeapons.size) showWeapons();
    }
    if (isStable && recoverStableSave && stableHostReady() && game.state().mode === "play") {
        const folder = storage.save.slot();
        const identity = folder == null ? undefined : slotTimes()?.get(folder);
        const journal = records();
        let record = folder == null ? undefined : journal[folder];
        if (record?.savedAt !== identity && typeof identity === "string" && !identity.startsWith("slot:")) {
            const matching = Object.values(journal).filter(entry => entry.savedAt === identity);
            if (matching.length === 1) [record] = matching;
        }
        if (record && identity === record.savedAt) {
            for (const snapshot of record.snapshots) snapshots.set(snapshot.age, snapshot);
            if (snapshots.size) ensureFilter();
        }
        knownSlots = slotTimes();
        recoverStableSave = false;
    }
    if (!snapshots.size) {
        filter?.off();
        filter = undefined;
        return;
    }
    trackSaves();
    const { age, mode } = game.state();
    if (!age || mode !== "play") return;
    const snapshot = snapshots.get(age);
    if (!snapshot) return;
    if (isStable) {
        if (stableWrite) return;
        const before = readStable();
        if (!before) return;
        const expired = Date.now() >= snapshot.expiresAt;
        const target = expired ? snapshot.assignments.map(value => value.item && !items.held(value.item)
            ? { ...value, item: "", worn: false } : value)
            : before.map(value => ({ ...value, item: "", worn: false }));
        if (!expired && before.every(value => !value.item && !value.worn)) return;
        setStable(before, target).then(applied => {
            if (applied && expired && snapshots.get(age) === snapshot) {
                snapshots.delete(age);
                persist();
            }
        }).catch(() => undefined);
        return;
    }
    if (Date.now() < snapshot.expiresAt) return;
    const remaining = snapshot.assignments.filter(assignment => !restore(assignment));
    if (remaining.length) snapshots.set(age, { ...snapshot, assignments: remaining });
    else snapshots.delete(age);
    persist();
}

export function hasUnequippedSlots(age: Age): boolean {
    return snapshots.has(age);
}

async function unequipStable(age: Age, previous: Snapshot | undefined): Promise<Result> {
    if (!stableHostReady()) return { status: "unavailable", reason: "inventory_change_pending" };
    if (stableWrite || recoverStableSave) return { status: "unavailable", reason: "inventory_change_pending" };
    const before = readStable();
    if (!before) return { status: "unavailable" };
    const snapshot = { age, assignments: previous?.assignments ?? before, expiresAt: Date.now() + DURATION_MS };
    ensureFilter();
    knownSlots ??= slotTimes();
    trackSaves();
    snapshots.set(age, snapshot);
    persist();
    const target = before.map(assignment => ({ ...assignment, item: "", worn: false }));
    let applied = false;
    try {
        applied = await setStable(before, target);
    } finally {
        if (snapshots.get(age) === snapshot) {
            // An interrupted write also goes through restoration of the original snapshot.
            snapshot.expiresAt = Date.now() + DURATION_MS;
            persist();
        }
    }
    return applied
        ? { status: "applied", reason: "slots_unequipped" }
        : { status: "unavailable", reason: "inventory_change_pending" };
}

export async function unequipAllSlots(): Promise<Result> {
    if (!isStable && !has("items.clearEquipment")) return { status: "unavailable", reason: "native_equipment_build" };
    const { age } = game.state();
    if (!age) return { status: "unavailable" };
    if (storage.save.slot() == null) return { status: "unavailable", reason: "save_slot_required" };
    const previous = snapshots.get(age);
    const time = Date.now();
    if (previous && time >= previous.expiresAt) return { status: "unavailable", reason: "inventory_change_pending" };
    if (isStable) return unequipStable(age, previous);
    const assignments: Assignment[] = [];
    for (const slot of slots) {
        const item = game.flags.text(SLOTS[slot]);
        if (item == null) return { status: "unavailable" };
        assignments.push({ slot, item, worn: slot !== "weapon" && items.equipmentWorn(slot) === true });
    }

    ensureFilter();
    knownSlots ??= slotTimes();
    trackSaves();
    snapshots.set(age, { age, assignments: previous?.assignments ?? assignments, expiresAt: time + DURATION_MS });
    persist();
    assignments.forEach(({ slot, item, worn }) => {
        if (!item && !worn) return;
        if (slot !== "weapon" && worn && !items.setEquipmentWorn(slot, false)) return false;
        return items.clearEquipment(slot);
    });
    for (let frame = 0; frame < 3; frame++) {
        await new Promise<void>(resolve => game.after(0, () => resolve()));
        if (game.state().age !== age) return { status: "unconfirmed", reason: "slots_unequipped" };
        if (slots.every(slot => !game.flags.text(SLOTS[slot]) &&
            (slot === "weapon" || items.equipmentWorn(slot) === false))) {
            return { status: "applied", reason: "slots_unequipped" };
        }
    }
    // The saved snapshot preserves the original equipment while the remaining slots are retried.
    return { status: "unavailable", reason: "inventory_change_pending" };
}
