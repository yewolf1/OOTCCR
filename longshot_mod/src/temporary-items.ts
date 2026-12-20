import { has } from "longshot";
import actors from "longshot/actors";
import game from "longshot/game";
import input from "longshot/input";
import items from "longshot/items";
import { warn } from "longshot/log";
import storage from "longshot/storage";
import type { Result } from "./health.ts";
import type { Observation } from "./effects.ts";
import { acquisitionFlag, BOTTLES, capacityFor, capacityLimit, FIRST_BOTTLE_SLOT, heldItem, INVENTORY_SLOTS } from "./inventory.ts";
import { shouldBlockOcarina } from "./temporary-item-input.ts";

const PREFIX = "temporary-item-";
const RECOVERY_KEY = "temporary-item-saves";
const BOTTLE_PICKUPS_KEY = "temporary-bottle-pickups";
const DURATION_MS = 60_000;
const OCARINA_SLOT = 7;
const MASK_FLAG = "PlayerStatus.EquipHeadArmor";
const GROUND_PICKUP_RANGE = 2;
type Snapshot = { item: string; count: number; acquired: boolean; maskWorn?: boolean };
type Bottle = { valid: string; content: string; stock: string };
type BottleSnapshot = { content: string; stock: number };
type BottlePickup = { item: string; count: number; id: string };
type Removal = { originals: Snapshot[]; expires: number; id: string; bottle?: BottleSnapshot };
type LegacyRemoval = { item: string; count: number; expires: number; id: string };
type Recovery = { savedAt: number; slots: [number, Removal][] };
const removals = new Map<number, Removal>();
const restoring = new Set<Removal>();
const warned = new Set<Removal>();
const lastClearFrames = new Map<number, number>();
const slotsByItem = new Map(INVENTORY_SLOTS.flatMap((names, slot) => names.map(name => [name, slot] as const)));
const groundItems = new Map([
    ["Item_DekuStick", "Item_DekuStick"], ["Item_Bomb", "Item_Bomb"], ["Obj_Bomb", "Item_Bomb"],
    ["Item_Bombchu", "Item_Bombchu"], ["Obj_Bombchu", "Item_Bombchu"],
]);
const bottles = [...BOTTLES, "BottleE"].map(name => ({
    valid: `PlayerStatus.AssignableItem.BottleInfo.${name}.IsValid`,
    content: `PlayerStatus.AssignableItem.BottleInfo.${name}.BottleItem`,
    stock: `PouchData.${name}.StockNum`,
}));
const bottleAt = (slot: number) => BOTTLES[slot - FIRST_BOTTLE_SLOT] ? bottles[slot - FIRST_BOTTLE_SLOT] : undefined;
let knownSlots: Map<number, number> | undefined;
let repairingBottle = false;
let returningBottlePickup = false;
let useFilter: ReturnType<typeof input.pad.intercept> | undefined;
let blockedItemFrame = -1;
let blockedPickupFrame = -1;

function savedSlots() {
    if (typeof storage.saves.slots !== "function") return undefined;
    return new Map(storage.saves.slots().map(({ slot, savedAt }) => [slot, savedAt]));
}

function recoveryRecords() {
    return (storage.profile.get(RECOVERY_KEY) ?? {}) as Record<number, Recovery>;
}

function loadRemovals(): void {
    removals.clear();
    restoring.clear();
    warned.clear();
    lastClearFrames.clear();
    blockedItemFrame = blockedPickupFrame = -1;
    useFilter?.off();
    useFilter = undefined;
    knownSlots = undefined;
    const folder = storage.save.slot();
    if (folder == null) return;
    for (const key of storage.save.keys().filter(key => key.startsWith(PREFIX))) {
        const slot = Number(key.slice(PREFIX.length));
        const saved = storage.save.get(key) as Removal | LegacyRemoval | null;
        if (!saved || !INVENTORY_SLOTS[slot]) continue;
        if ("originals" in saved) {
            removals.set(slot, saved);
        } else {
            const { item, count, expires, id } = saved;
            removals.set(slot, { originals: [{ item, count, acquired: count > 0 }], expires, id });
        }
    }
    knownSlots = savedSlots();
    const slot = folder < 6 ? folder : folder / 2;
    const record = recoveryRecords()[slot];
    if (record && knownSlots?.get(slot) === record.savedAt) {
        for (const [index, removal] of record.slots) removals.set(index, removal);
    }
}

loadRemovals();
storage.save.loaded.on(loadRemovals);

export function hasTemporaryRemoval(slot: number): boolean {
    return removals.has(slot);
}

export function isTemporarilyRemoved(item: string): boolean {
    const slot = slotsByItem.get(item);
    return slot !== undefined && hasTemporaryRemoval(slot);
}

function acquiredFlag(item: string): string | undefined {
    const flag = acquisitionFlag(item);
    return flag && game.flags.has(flag) ? flag : undefined;
}

function readSlot(slot: number): Snapshot[] | null {
    const contents: Snapshot[] = [];
    for (const item of INVENTORY_SLOTS[slot]) {
        const count = heldItem(item);
        if (count == null || count < 0 || count > 999) return null;
        const flag = acquiredFlag(item);
        const acquired = Boolean(flag && game.flags.get(flag) !== 0);
        if (count || acquired) {
            const entry: Snapshot = { item, count, acquired };
            if (item.startsWith("Armor_Child_Mask_") && has("items.clearEquipment") && game.flags.text(MASK_FLAG) === item) {
                entry.maskWorn = items.equipmentWorn("accessory") === true;
            }
            contents.push(entry);
        }
    }
    return contents;
}

function ensureUseFilter(): void {
    useFilter ??= input.pad.intercept(draft => {
        const buttons = { ...draft.buttons };
        if (repairingBottle || draft.frame <= blockedItemFrame) buttons.zr = false;
        if (shouldBlockOcarina(game.state().mode, removals.get(OCARINA_SLOT)?.expires, Date.now())) {
            buttons.dpadLeft = false;
        }
        if (draft.frame <= blockedPickupFrame) buttons.a = false;
        draft.buttons = buttons;
    });
}

function warnOnce(removal: Removal, error: unknown): void {
    if (warned.has(removal)) return;
    warned.add(removal);
    warn(`OOTCCR: retrait temporaire : ${error}`);
}

function clearBottle(bottle: Bottle): boolean {
    // IsValid controls whether the game can select the bottle, independently of its stored contents.
    return game.flags.get(bottle.valid) === 0 || game.flags.set(bottle.valid, 0);
}

function toggleBottle(slot: number, bottle: Bottle, previous: Removal | undefined, id: string, now: number): Result | Observation {
    if (!game.flags.has(bottle.valid) || !game.flags.has(bottle.stock) || typeof game.flags.enumValue !== "function") {
        return { status: "unsupported" };
    }
    const valid = game.flags.get(bottle.valid);
    const stock = game.flags.get(bottle.stock);
    const content = game.flags.enumValue(bottle.content);
    if (valid == null || stock == null || content == null) return { status: "unavailable", retry: true };
    if (!previous && (valid === 0 || stock === 0)) return { status: "unavailable", reason: "item_not_owned" };
    if (repairingBottle || returningBottlePickup) return { status: "unavailable", reason: "inventory_change_pending" };
    const removal = { originals: [], bottle: previous?.bottle ?? { content, stock }, expires: now + DURATION_MS, id };
    storage.save.set(PREFIX + slot, removal);
    try {
        if (!clearBottle(bottle)) throw new Error("le retrait de la bouteille a été refusé");
    } catch (error) {
        if (previous) storage.save.set(PREFIX + slot, previous);
        else storage.save.remove(PREFIX + slot);
        warnOnce(removal, error);
        return { status: "unavailable", retry: true };
    }
    removals.set(slot, removal);
    if (previous) warned.delete(previous);
    if (valid === 0) return { status: "applied" };
    return { result: { status: "pending", before: valid }, read: () => game.flags.get(bottle.valid), target: 0 };
}

function guardGroundItems(frame: number, time: number): void {
    const active = new Map<string, Removal>();
    for (const [file, item] of groundItems) {
        const slot = slotsByItem.get(item);
        const removal = slot === undefined ? undefined : removals.get(slot);
        if (removal && time < removal.expires) active.set(file, removal);
    }
    if (!active.size) return;
    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (!link?.position || !link.rotation) return;
    const origin = link.position;
    const yaw = link.rotation.yaw * Math.PI / 180;
    const nearby = actors.list({ near: { position: origin, within: GROUND_PICKUP_RANGE }, limit: 64 });
    for (const { file, position, lift, visible } of nearby) {
        const removal = active.get(file);
        if (!removal || !position || !lift || visible === false) continue;
        const x = position.x - origin.x;
        const z = position.z - origin.z;
        const distance = Math.hypot(x, z);
        if ((lift === "lifting" || lift === "carried") && distance < 1.25) {
            blockedItemFrame = frame + 1;
        } else if (lift === "free" || lift === "putDown" || lift === "fell") {
            const forward = x * Math.sin(yaw) + z * Math.cos(yaw);
            if (distance > 0.35 && forward < distance * 0.35) continue;
            blockedPickupFrame = frame + 1;
        } else {
            continue;
        }
        try {
            ensureUseFilter();
        } catch (error) {
            warnOnce(removal, error);
        }
    }
}

function clearSlot(slot: number, removal: Removal): void {
    try {
        const { frame } = game.state();
        if (lastClearFrames.get(slot) === frame) return;
        const contents = readSlot(slot);
        if (!contents?.length) return;
        lastClearFrames.set(slot, frame);
        // A pickup can appear while a remove or a flag write is still being applied.
        try {
            if (slot !== OCARINA_SLOT) blockedItemFrame = frame + 1;
            ensureUseFilter();
        } catch (error) {
            warnOnce(removal, error);
        }
        for (const { item, count, acquired, maskWorn } of contents) {
            if (maskWorn !== undefined) {
                if (maskWorn && !items.setEquipmentWorn("accessory", false)) continue;
                if (!items.clearEquipment("accessory")) continue;
            }
            if (count > 0 && !items.remove(item, { count })) continue;
            const flag = acquired ? acquiredFlag(item) : undefined;
            if (flag) game.flags.set(flag, 0);
        }
    } catch (error) {
        warnOnce(removal, error);
    }
}

export function updateTemporaryItems(): void {
    if (!removals.size && !useFilter) return;
    const { frame, mode } = game.state();
    const now = Date.now();
    const ocarinaBlocked = shouldBlockOcarina(mode, removals.get(OCARINA_SLOT)?.expires, now);
    if (ocarinaBlocked && !useFilter) {
        try {
            ensureUseFilter();
        } catch (error) {
            const removal = removals.get(OCARINA_SLOT);
            if (removal) warnOnce(removal, error);
        }
    }
    if (useFilter && !ocarinaBlocked && !repairingBottle && frame > Math.max(blockedItemFrame, blockedPickupFrame)) {
        useFilter.off();
        useFilter = undefined;
    }
    if (mode !== "play") return;
    guardGroundItems(frame, now);
    for (const [slot, removal] of removals) {
        if (now >= removal.expires) continue;
        const bottle = bottleAt(slot);
        if (!bottle) clearSlot(slot, removal);
        else if (!repairingBottle) {
            try {
                clearBottle(bottle);
                if (removal.bottle && has("items.nativeItemSelected")) {
                    const content = removal.bottle.content;
                    const choices = content === "Empty" ? ["Item_Bottle", "Item_Bottle_Empty"] : [bottleItem(content)];
                    if (choices.some(item => items.nativeItemSelected(item) && !items.nativeItemEligible(item))) {
                        blockedItemFrame = frame + 1;
                        ensureUseFilter();
                    }
                }
            } catch (error) {
                warnOnce(removal, error);
            }
        }
    }
}

items.granted.on(({ item }) => {
    if (!removals.size) return;
    const slot = slotsByItem.get(item);
    if (slot === undefined) return;
    const removal = removals.get(slot);
    if (removal && Date.now() < removal.expires && game.state().mode === "play") clearSlot(slot, removal);
});

export function toggleItem(slot: number | undefined, id: string): Result | Observation {
    if (slot === undefined || !INVENTORY_SLOTS[slot]) return { status: "unsupported" };
    if (storage.save.slot() == null) return { status: "unavailable", reason: "save_slot_required" };
    const previous = removals.get(slot);
    const now = Date.now();
    if (previous && now >= previous.expires) return { status: "unavailable", reason: "inventory_change_pending" };
    const bottle = bottleAt(slot);
    if (bottle) return toggleBottle(slot, bottle, previous, id, now);
    const contents = readSlot(slot);
    if (!contents) return { status: "unavailable", retry: true };
    if (!previous && !contents.length) return { status: "unavailable", reason: "item_not_owned" };
    const removal = { originals: previous?.originals ?? contents, expires: now + DURATION_MS, id };
    storage.save.set(PREFIX + slot, removal);
    removals.set(slot, removal);
    if (previous) warned.delete(previous);
    if (!contents.length) return { status: "applied" };
    clearSlot(slot, removal);
    return {
        result: { status: "pending", before: contents.reduce((total, entry) => total + Math.max(entry.count, 1), 0) },
        read: () => readSlot(slot)?.reduce((total, entry) => total + Math.max(entry.count, 1), 0),
        target: 0,
    };
}

const bottleItem = (content: string) => content === "Empty" ? "Item_Bottle" : `Item_Bottle_${content}`;
const nextPlayFrame = () => new Promise<void>(resolve => game.after(0, () => resolve()));
const bottlePickups = () => (storage.save.get(BOTTLE_PICKUPS_KEY) ?? []) as BottlePickup[];

async function restoreBottle(index: number, removal: Removal, original: BottleSnapshot): Promise<boolean> {
    if (repairingBottle) return false;
    const bottle = bottles[index];
    const stock = game.flags.get(bottle.stock);
    const content = game.flags.enumValue(bottle.content);
    if (stock == null || content == null) return false;
    if (stock <= original.stock && content === original.content) {
        return game.flags.get(bottle.valid) === 1 || game.flags.set(bottle.valid, 1);
    }

    // The game can reuse an invalid bottle even while its pouch entry is still occupied.
    // Hold that pickup until all active bottle slots have been reinstated.
    const pending = bottlePickups();
    if (!pending.some(pickup => pickup.id === removal.id) && stock > original.stock) {
        pending.push({ item: bottleItem(content), count: stock - original.stock, id: removal.id });
        storage.save.set(BOTTLE_PICKUPS_KEY, pending);
    }
    if (content === original.content) {
        return game.flags.set(bottle.stock, original.stock) && game.flags.set(bottle.valid, 1);
    }

    // A native grant fills the first invalid bottle. Temporarily reserve any preceding holes
    // to restore the contents to the same position, using the game's own bottle creation path.
    const reserved = bottles.slice(0, index).filter(entry => game.flags.get(entry.valid) === 0);
    repairingBottle = true;
    try {
        ensureUseFilter();
        for (const entry of reserved) if (!game.flags.set(entry.valid, 1)) return false;
        if (!game.flags.set(bottle.valid, 0) || !game.flags.set(bottle.stock, original.stock - 1)) return false;
        await nextPlayFrame();
        if (removals.get(index + FIRST_BOTTLE_SLOT) !== removal) return false;
        const result = await items.grant(bottleItem(original.content), { key: `restore-bottle-${removal.id}` });
        await nextPlayFrame();
        return result !== "dropped" && game.flags.enumValue(bottle.content) === original.content;
    } finally {
        if (removals.get(index + FIRST_BOTTLE_SLOT) === removal) {
            for (const entry of reserved) game.flags.set(entry.valid, 0);
        }
        repairingBottle = false;
    }
}

async function returnBottlePickup(): Promise<void> {
    if (repairingBottle || returningBottlePickup || [...removals.values()].some(removal => removal.bottle)) return;
    const pending = bottlePickups();
    const pickup = pending[0];
    if (!pickup || !bottles.some(bottle => game.flags.get(bottle.valid) === 0)) return;
    returningBottlePickup = true;
    try {
        const result = await items.grant(pickup.item, { key: `return-bottle-${pickup.id}-${pickup.count}` });
        if (result === "dropped" || !bottlePickups().some(entry => entry.id === pickup.id)) return;
        if (pickup.count > 1) pending[0] = { ...pickup, count: pickup.count - 1 };
        else pending.shift();
        if (pending.length) storage.save.set(BOTTLE_PICKUPS_KEY, pending);
        else storage.save.remove(BOTTLE_PICKUPS_KEY);
    } finally {
        returningBottlePickup = false;
    }
}

async function restore(slot: number, removal: Removal): Promise<void> {
    if (removal.bottle && !await restoreBottle(slot - FIRST_BOTTLE_SLOT, removal, removal.bottle)) return;
    if (removals.get(slot) !== removal) return;
    for (const { item, count, acquired, maskWorn } of removal.originals) {
        if (removals.get(slot) !== removal) return;
        const held = heldItem(item);
        const capacity = capacityFor(item);
        const limit = capacity ? capacityLimit(capacity) : count;
        if (held == null || limit == null || (count > 0 && limit === 0)) return;
        const target = Math.min(count, limit);
        if (held < target) {
            const key = removal.originals.length === 1 ? `restore-${removal.id}` : `restore-${removal.id}-${item}`;
            if (await items.grant(item, { count: target - held, key }) === "dropped") {
                warnOnce(removal, `la restauration de ${item} a été refusée`);
                return;
            }
        }
        if (removals.get(slot) !== removal) return;
        const flag = acquired ? acquiredFlag(item) : undefined;
        if (flag && game.flags.get(flag) === 0 && !game.flags.set(flag, 1)) return;
        if (maskWorn !== undefined && game.state().age === "child" && has("items.setEquipment")) {
            const assigned = game.flags.text(MASK_FLAG);
            if (assigned === "" || assigned === item) {
                if (items.equipmentEligible("accessory", item) !== true) return;
                if (assigned !== item) {
                    items.setEquipment("accessory", item);
                    return;
                }
                if (maskWorn && items.equipmentWorn("accessory") !== true) {
                    items.setEquipmentWorn("accessory", true);
                    return;
                }
            }
        }
    }
    storage.save.remove(PREFIX + slot);
    removals.delete(slot);
    warned.delete(removal);
}

export function restoreItems(): void {
    if (knownSlots) {
        const current = savedSlots();
        if (current) {
            const changes = [...current].filter(([slot, time]) => knownSlots?.get(slot) !== time);
            knownSlots = current;
            const active = [...removals].filter(([slot]) => slot >= FIRST_BOTTLE_SLOT);
            if (active.length && changes.length) {
                const records = recoveryRecords();
                for (const [slot, savedAt] of changes) records[slot] = { savedAt, slots: active };
                storage.profile.set(RECOVERY_KEY, records);
            }
        }
    }
    if (game.state().mode !== "play") return;
    returnBottlePickup().catch(error => warn(`OOTCCR: restitution de bouteille : ${error}`));
    const now = Date.now();
    for (const [slot, removal] of removals) {
        if (now < removal.expires || restoring.has(removal)) continue;
        restoring.add(removal);
        restore(slot, removal).catch(error => warnOnce(removal, error)).finally(() => restoring.delete(removal));
    }
}
