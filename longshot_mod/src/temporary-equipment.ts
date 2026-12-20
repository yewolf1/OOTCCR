import { has } from "longshot";
import game from "longshot/game";
import items from "longshot/items";
import storage from "longshot/storage";
import type { Result } from "./health.ts";

const DURATION_MS = 120_000;
const SAVE_KEY = "temporary-equipment";
const RECOVERY_KEY = "temporary-equipment-saves";
const KOKIRI_TUNICS = { child: "Obj_Armor_Child_Normal", adult: "Armor_Adult_Normal" } as const;
const EQUIPMENT = {
    kokiri_tunic: ["tunic", KOKIRI_TUNICS],
    goron_tunic: ["tunic", "Armor_Adult_Goron"],
    zora_tunic: ["tunic", "Armor_Adult_Zora"],
    iron_boots: ["boots", "Armor_Adult_HeavyBoot"],
    hover_boots: ["boots", "Armor_Adult_HoverBoot"],
    deku_shield: ["shield", "Weapon_Shield_Deku"],
    hylian_shield: ["shield", "Weapon_Shield_Hylian"],
    mirror_shield: ["shield", "Weapon_Shield_Mirror"],
} as const;
const ASSIGNMENT = {
    tunic: "PlayerStatus.EquipArmor",
    boots: "PlayerStatus.EquipBoot",
    shield: "PlayerStatus.EquipShield",
};

type Slot = keyof typeof ASSIGNMENT;
type Lease = {
    slot: Slot; item: string; count: number; expires: number; id: string;
    age: ReturnType<typeof game.state>["age"]; equipped: string | null;
    appliedEquipment?: string | null;
};
type SaveRecord = { savedAt: number; leases: Lease[] };

let leases = new Map<Slot, Lease>();
const busy = new Set<Lease>();
let knownSlots: Map<number, number> | undefined;

function slotTimes(): Map<number, number> | undefined {
    if (typeof storage.saves.slots !== "function") return;
    return new Map(storage.saves.slots().map(({ slot, savedAt }) => [slot, savedAt]));
}

function records(): Record<number, SaveRecord> {
    return (storage.profile.get(RECOVERY_KEY) ?? {}) as Record<number, SaveRecord>;
}

function loadLeases() {
    const saved = storage.save.get(SAVE_KEY) as Lease[] | null;
    const folder = storage.save.slot();
    knownSlots = undefined;
    let restored = saved ?? [];
    if (folder != null && typeof storage.saves.slots === "function") {
        knownSlots = slotTimes();
        const slot = folder < 6 ? folder : folder / 2;
        const record = records()[slot];
        if (record && knownSlots?.get(slot) === record.savedAt) restored = record.leases;
    }
    leases = new Map(restored.map(lease => [lease.slot, lease]));
}

function persist() {
    if (leases.size) storage.save.set(SAVE_KEY, [...leases.values()]);
    else storage.save.remove(SAVE_KEY);
}

function trackSaves() {
    if (!knownSlots || !leases.size) return;
    const current = slotTimes();
    if (!current) return;
    const previous = knownSlots;
    knownSlots = current;
    const changed = [...current].filter(([slot, time]) => previous.get(slot) !== time);
    if (!changed.length) return;
    const journal = records();
    for (const [slot, savedAt] of changed) journal[slot] = { savedAt, leases: [...leases.values()] };
    storage.profile.set(RECOVERY_KEY, journal);
}

storage.save.loaded.on(loadLeases);
loadLeases();

async function setCount(lease: Lease, target: number, key?: string): Promise<boolean> {
    const count = items.held(lease.item);
    if (count == null) return false;
    if (count === target) return true;
    if (lease.item === KOKIRI_TUNICS.child || lease.item === KOKIRI_TUNICS.adult) {
        // The default tunic's native give/take can leave its pouch count unchanged.
        const stock = `PouchData.${lease.item}.StockNum`;
        if (!game.flags.has(stock) || !game.flags.set(stock, target)) return false;
    } else if (count < target) {
        const result = await items.grant(lease.item, { count: target - count, key });
        if (result === "dropped") return false;
    } else if (!items.remove(lease.item, { count: count - target })) {
        return false;
    }
    await new Promise<void>(resolve => game.after(0, () => resolve()));
    return items.held(lease.item) === target;
}

async function restore(lease: Lease) {
    const worn = game.flags.text(ASSIGNMENT[lease.slot]);
    if (!await setCount(lease, lease.count) || leases.get(lease.slot) !== lease) return;
    if (game.state().age === lease.age && lease.equipped && has("items.setEquipment") &&
        (!worn || worn === lease.item || worn === lease.equipped || worn === lease.appliedEquipment)) {
        if (items.equipmentEligible(lease.slot, lease.equipped) === true &&
            !items.setEquipment(lease.slot, lease.equipped)) return;
    }
    trackSaves();
    leases.delete(lease.slot);
    persist();
}

export function restoreEquipment(): void {
    trackSaves();
    if (game.state().mode !== "play") return;
    for (const lease of leases.values()) {
        if (busy.has(lease) || Date.now() < lease.expires) continue;
        busy.add(lease);
        restore(lease).catch(() => undefined).finally(() => busy.delete(lease));
    }
}

export async function toggleEquipment(choice: string | undefined, id: string): Promise<Result> {
    if (!choice || !Object.hasOwn(EQUIPMENT, choice)) return { status: "unsupported" };
    if (storage.save.slot() == null) return { status: "unavailable", reason: "save_slot_required" };
    const [slot, equipment] = EQUIPMENT[choice as keyof typeof EQUIPMENT];
    const age = game.state().age;
    const item = typeof equipment === "string" ? equipment : age && equipment[age];
    if (!item) return { status: "unavailable" };
    const previous = leases.get(slot);
    const now = Date.now();
    if (previous) {
        if (previous.item !== item || busy.has(previous) || previous.expires <= now) {
            return { status: "unavailable", reason: "equipment_slot_pending" };
        }
        trackSaves();
        previous.expires = now + DURATION_MS;
        persist();
        return { status: "applied", reason: "temporary_equipment" };
    }

    const count = items.held(item);
    if (count == null) return { status: "unavailable", retry: true };
    const lease: Lease = {
        item, slot, count, id, expires: now + DURATION_MS,
        age, equipped: game.flags.text(ASSIGNMENT[slot]),
    };
    knownSlots ??= slotTimes();
    trackSaves();
    leases.set(slot, lease);
    persist();
    busy.add(lease);
    try {
        const target = count === 0 ? 1 : 0;
        if (await setCount(lease, target, `reward-${id}`)) {
            if (leases.get(slot) !== lease) return { status: "unavailable" };
            lease.appliedEquipment = game.flags.text(ASSIGNMENT[slot]);
            lease.expires = Date.now() + DURATION_MS;
            persist();
            return { status: "applied", before: count, after: target, reason: "temporary_equipment" };
        }
        // Keep the original snapshot if the game only applied part of the change.
        if (leases.get(slot) === lease && items.held(item) === count) {
            leases.delete(slot);
            persist();
            return { status: "unavailable", reason: "equipment_slot_pending" };
        }
        return { status: "unconfirmed" };
    } finally {
        busy.delete(lease);
    }
}
