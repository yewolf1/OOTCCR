import { has } from "longshot";
import actors from "longshot/actors";
import game from "longshot/game";
import items from "longshot/items";
import player from "longshot/player";
import storage from "longshot/storage";
import { every } from "longshot/time";
import { applyQuarterHeart, QUARTER_HEART, type Result } from "./health.ts";
import { isTemporaryLimit } from "./action-retry.ts";
import { removeFinalCapacity } from "./final-capacity.ts";
import { giveHeartContainer } from "./heart-container.ts";
import { changeHeartCapacity } from "./heart-capacity.ts";
import { acquisitionFlag, CAPACITIES, capacityFor, capacityLimit, heldItem, INVENTORY_SLOTS, type Capacity } from "./inventory.ts";
import { applyLinkSpecial, applyLinkStatus } from "./link-status.ts";
import { changeMagicCapacity, MAGIC, MAGIC_MAX } from "./magic-capacity.ts";
import { specialSpawn } from "./special-spawn.ts";
import { toggleEquipment } from "./temporary-equipment.ts";
import { hasTemporaryRemoval, isTemporarilyRemoved, toggleItem } from "./temporary-items.ts";
import { hasUnequippedSlots, unequipAllSlots } from "./temporary-unequip.ts";
import { isStable, requestStableWrite, stableHost, stableHostReady } from "./stable-host.ts";
import { teleport } from "./world-effects.ts";

type Arguments = { choice?: string; amount?: number; slot?: number; variant?: number; name?: string; add?: boolean };
export type Observation = { result: Result; read: () => number | null | undefined; target: number };
export type Effect = Result | Observation | Promise<Result>;

const AMMO = new Map([
    ["sticks", "Item_DekuStick"], ["nuts", "Item_DekuNut"], ["bombs", "Item_Bomb"],
    ["arrows", "Item_Arrow_Normal"], ["seeds", "Item_DekuSeed"], ["bombchu", "Item_Bombchu"],
]);
const QUEST = new Map([
    ["forest", "Item_Medal_Forest"], ["fire", "Item_Medal_Fire"], ["water", "Item_Medal_Water"],
    ["spirit", "Item_Medal_Spirit"], ["shadow", "Item_Medal_Shadow"], ["light", "Item_Medal_Light"],
    ["minuet", "Item_Melody_ForestMinuet"], ["bolero", "Item_Melody_FireBolero"],
    ["serenade", "Item_Melody_WaterSerenade"], ["requiem", "Item_Melody_SpiritRequiem"],
    ["nocturne", "Item_Melody_ShadowNocturne"], ["prelude", "Item_Melody_LightPrelude"],
    ["lullaby", "Item_Melody_ZeldaLullaby"], ["epona", "Item_Melody_EponaSong"],
    ["saria", "Item_Melody_SariaSong"], ["sun", "Item_Melody_SunSong"],
    ["time", "Item_Melody_TimeSong"], ["storms", "Item_Melody_StormSong"],
    ["emerald", "Item_Stone_Forest"], ["ruby", "Item_Stone_Fire"], ["sapphire", "Item_Stone_Water"],
    ["agony", "Item_AgonyStone"], ["gerudo", "Item_Token_Gerudo"],
]);
const STRENGTH_UPGRADES = ["Item_Gauntlet_Goron", "Armor_Adult_Gauntlet_Silver", "Armor_Adult_Gauntlet_Gold"];
const BRACELET_ALIAS = "Armor_Child_Gauntlet_Goron";
const SWORDS = new Map([
    ["kokiri", "Weapon_Sword_Kokiri"], ["ms", "Weapon_Sword_Master"], ["biggoron", "Weapon_Sword_Biggoron"],
]);
const UPGRADES = new Map([
    ["wallet", [null, "Item_Wallet_Medium", "Item_Wallet_Large"]],
    ["strength", [null, ...STRENGTH_UPGRADES]],
    ["scale", [null, "Item_Scale_Silver", "Item_Scale_Gold"]],
]);
const life = () => player.state()?.life;
const pendingInventoryChanges = new Set<number | Capacity>();
let swordRequestPending = false;
const nextPlayFrame = () => new Promise<void>(resolve => game.after(0, () => resolve()));
const equippedSword = () => game.flags.text("PlayerStatus.EquipWeapon");

export function inventoryResource(action: string, args: Arguments): string {
    if (action === "upgrade" || action === "inventory_upgrade") {
        switch (args.name) {
            case "wallet": return "rupees";
            case "strength": return "inventory:bomb_bag";
            case "scale": return "inventory:scale";
        }
        if (args.name && CAPACITIES.has(args.name)) return "inventory:" + args.name;
    }
    let item: string | undefined;
    if (action === "ammo") {
        item = AMMO.get(args.name ?? "");
    } else if (action === "inventory_edit" || action === "item_toggle") {
        const slot = args.slot;
        if (slot !== undefined) {
            const itemsInSlot = INVENTORY_SLOTS[slot] ?? [];
            if (itemsInSlot.some(name => name.startsWith("Armor_Child_Mask_"))) return "inventory";
            item = itemsInSlot[args.variant ?? 0];
            if (item && !capacityFor(item)) return "inventory:slot:" + slot;
        }
    }
    const capacity = item && capacityFor(item);
    if (capacity) {
        for (const [name, candidate] of CAPACITIES) {
            if (candidate === capacity) return "inventory:" + name;
        }
    }
    return "inventory";
}
let swordSaveGeneration = 0;
storage.save.loaded.on(() => { swordSaveGeneration++; });

async function equipNativeStableSword(age: "child" | "adult", sword: string, id: string): Promise<Result> {
    const generation = swordSaveGeneration;
    const sameContext = () => generation === swordSaveGeneration &&
        game.state().age === age && game.state().mode === "play";
    if (!sameContext()) return { status: "unavailable" };
    if (sword) {
        const stock = items.held(sword);
        if (stock == null) return { status: "unavailable" };
        if (stock === 0) {
            const grant = await grantItem(sword, 1, id, stock);
            if (grant.status !== "applied" && grant.status !== "already_applied") return grant;
            await nextPlayFrame();
            if (!sameContext() || !items.held(sword)) return { status: "unconfirmed" };
        }
    }
    const current = equippedSword();
    if (current == null || !stableHostReady()) return { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
    if (current === sword) return { status: "applied" };
    const request = requestStableWrite("SWORD", { before: current, target: sword, age });
    return new Promise(resolve => {
        const watch = every(0.1, () => {
            const reply = stableHost?.swordResponse;
            const applied = sameContext() && reply?.id === request.id && reply.applied && equippedSword() === sword;
            const refused = reply?.id === request.id && !reply.applied;
            if (!applied && !refused && sameContext() && Date.now() < request.expiresAt + 500) return;
            watch.off();
            resolve(applied ? { status: "applied" } : { status: "unconfirmed", reason: "sword_equip_unconfirmed" });
        });
    });
}

async function setSwordStock(item: string, value: number): Promise<boolean> {
    const stock = `PouchData.${item}.StockNum`;
    if (items.held(item) === value) return true;
    if (!game.flags.set(stock, value)) return false;
    await nextPlayFrame();
    return items.held(item) === value;
}

async function equipStableSword(current: string, sword: string, id: string): Promise<Result> {
    const before = current ? items.held(current) : 0;
    const owned = sword ? items.held(sword) : 0;
    if (before == null || owned == null || [current, sword].some(item => item &&
        !game.flags.has(`PouchData.${item}.StockNum`))) return { status: "unavailable" };
    const age = game.state().age;
    const canChange = () => game.state().mode === "play" && game.state().age === age;
    if (!canChange() || current && !before) return { status: "unavailable" };
    let restored = true;
    let applied = false;
    try {
        if (current) {
            if (!items.remove(current, { count: before })) return { status: "unavailable", reason: "write_not_accepted" };
            await nextPlayFrame();
            if (!canChange() || equippedSword() || !await setSwordStock(current, before)) {
                return { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
            }
        }
        if (sword) {
            // The stable game constructs the active weapon when it receives a first copy.
            if (owned && !await setSwordStock(sword, 0)) return { status: "refused" };
            if (!canChange()) return { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
            const granted = await items.grant(sword, { count: Math.max(1, owned), key: `reward-${id}` });
            if (granted === "dropped") return { status: "refused" };
            await nextPlayFrame();
        }
        applied = canChange() && equippedSword() === sword;
    } finally {
        if (!applied && current && !equippedSword() && canChange() && await setSwordStock(current, 0)) {
            await items.grant(current, { count: before, key: `restore-${id}` });
            await nextPlayFrame();
        }
        // Put back any stock consumed by an interrupted native call without equipping it.
        if (current && items.held(current) !== before) restored = await setSwordStock(current, before);
        if (sword && owned && items.held(sword) !== owned) restored = await setSwordStock(sword, owned) && restored;
    }
    return restored && applied
        ? { status: "applied" }
        : { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
}

function observe(result: Result, read: Observation["read"], target: number): Result | Observation {
    return result.status === "pending" ? { result, read, target } : result;
}

function changeNumber(read: Observation["read"], write: (value: number) => boolean, target: number): Result | Observation {
    const before = read();
    if (before == null) return { status: "unavailable" };
    if (before === target) return { status: "already_applied", before, after: before };
    const accepted = write(target);
    return observe({ status: accepted ? "pending" : "unavailable", before, ...(!accepted && { retry: true }) }, read, target);
}

async function killLink(): Promise<Result> {
    const before = life();
    const map = game.state().map;
    if (before == null || before <= 0) return { status: "unavailable", reason: "player_unavailable" };
    return new Promise(resolve => {
        let frames = 0;
        let done = false;
        const finish = (result: Result) => {
            if (done) return;
            done = true;
            died.off();
            damaged.off();
            update.off();
            resolve(result);
        };
        const died = actors.died.on(event => {
            if (event.type === "Player") finish({ status: "applied", before, after: 0 });
        });
        const damaged = actors.damaged.on(event => {
            if (event.type === "Player" && event.life === 0) finish({ status: "applied", before, after: 0 });
        });
        const update = game.update.on(() => {
            const state = game.state();
            const current = life();
            if (current === 0) return finish({ status: "applied", before, after: 0 });
            if (state.map !== map || state.mode === "title") return finish({ status: "unconfirmed", before });
            if (state.mode !== "play" || current == null) return;
            if (++frames < 180) return;
            // Longshot itself retries a lethal hit up to 12 times. Wait for those attempts to finish.
            finish(current === before
                ? { status: "unavailable", reason: "write_not_accepted", before }
                : { status: "unconfirmed", before, after: current });
        });
        try {
            if (!player.kill()) finish({ status: "unavailable", reason: "write_not_accepted", before });
        } catch (error) {
            finish(isTemporaryLimit(error)
                ? { status: "unavailable", reason: "write_not_accepted", before }
                : { status: "unconfirmed", before });
        }
    });
}

async function grantItem(item: string, count: number, id: string, before: number): Promise<Result> {
    try {
        const result = await items.grant(item, { count, key: `reward-${id}` });
        if (result === "dropped") return { status: "refused", retry: true };
        if (result === "known") return { status: "already_applied" };
        let after = heldItem(item);
        for (let frame = 0; frame < 10 && (after == null || after <= before); frame++) {
            await nextPlayFrame();
            after = heldItem(item);
        }
        return { status: after != null && after > before ? "applied" : "unconfirmed", before, after: after ?? undefined };
    } catch (error) {
        if (isTemporaryLimit(error)) return { status: "unavailable", reason: "inventory_change_pending" };
        throw error;
    }
}

function removeItem(item: string, count: number, before: number): Effect {
    if (before === 0) return { status: "already_applied" };
    const accepted = items.remove(item, { count });
    return observe(
        { status: accepted ? "pending" : "unavailable", before, ...(!accepted && { retry: true }) },
        () => heldItem(item), Math.max(0, before - count),
    );
}

async function equipSword(choice: string | undefined, id: string): Promise<Result> {
    const sword = choice === "swordless" ? "" : SWORDS.get(choice ?? "");
    if (sword === undefined) return { status: "invalid_input" };
    const age = game.state().age;
    if (!age) return { status: "unavailable" };
    if (swordRequestPending || hasUnequippedSlots(age)) {
        return { status: "unavailable", reason: "inventory_change_pending" };
    }
    const stableNative = isStable && stableHostReady() && stableHost?.swordReady;
    if (!stableNative && sword && (age === "child") !== (choice === "kokiri")) {
        return { status: "unavailable", reason: "sword_age" };
    }
    const currentSword = equippedSword();
    if (currentSword === sword) return { status: "already_applied" };
    if (currentSword === null) return { status: "unavailable" };
    const nativeAssignment = has(sword ? "items.setEquipment" : "items.clearEquipment");
    if (!nativeAssignment && !isStable && (currentSword || !sword)) {
        return { status: "unavailable", reason: "native_equipment_build" };
    }
    swordRequestPending = true;
    try {
        if (stableNative) return await equipNativeStableSword(age, sword, id);
        if (!nativeAssignment && isStable) return await equipStableSword(currentSword, sword, id);
        if (sword) {
            const count = items.held(sword);
            if (count == null) return { status: "unavailable" };
            if (count === 0 || !nativeAssignment) {
                const grant = await grantItem(sword, 1, id, count);
                if (grant.status !== "applied" && grant.status !== "already_applied") return grant;
                await nextPlayFrame();
                if (game.state().age !== age) return { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
            }
        }
        if (nativeAssignment && equippedSword() !== sword) {
            const assigned = sword ? items.setEquipment("weapon", sword) : items.clearEquipment("weapon");
            if (!assigned) return { status: "unavailable", reason: "write_not_accepted" };
            await nextPlayFrame();
            if (game.state().age !== age) return { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
        }
        return equippedSword() === sword
            ? { status: "applied" }
            : { status: "unconfirmed", reason: "sword_equip_unconfirmed" };
    } finally {
        swordRequestPending = false;
    }
}

async function runInventoryChange(key: number | Capacity, change: () => Promise<Result>): Promise<Result> {
    pendingInventoryChanges.add(key);
    try {
        return await change();
    } finally {
        pendingInventoryChanges.delete(key);
    }
}

async function ensureBombStrength(id: string): Promise<Result> {
    const hasStrength = () => [...STRENGTH_UPGRADES, BRACELET_ALIAS].some(item => (items.held(item) ?? 0) > 0);
    if (hasStrength()) return { status: "already_applied" };
    const grant = await grantItem(STRENGTH_UPGRADES[0], 1, `${id}-strength`, 0);
    if (hasStrength()) return { status: "applied" };
    if (grant.status === "unavailable") return grant;
    return grant.status === "refused" && grant.retry
        ? { status: "refused", retry: true, reason: "bomb_strength_required" }
        : { status: "unconfirmed", reason: "bomb_strength_required" };
}

async function grantInventoryItem(item: string, id: string, before: number, capacity?: Capacity): Promise<Result> {
    const strength = item === "Item_Bomb" ? await ensureBombStrength(id) : undefined;
    if (strength && strength.status !== "applied" && strength.status !== "already_applied") return strength;
    if (capacity) {
        const limit = capacityLimit(capacity);
        if (limit === null) return { status: "unavailable" };
        if (limit === 0) {
            const bag = await grantItem(capacity.bags[0], 1, `${id}-bag`, 0);
            if (bag.status === "refused" || bag.status === "unavailable") return bag;
            if (!capacityLimit(capacity)) return { status: "unconfirmed", reason: "ammo_capacity_required" };
        }
    }
    // A native bag grant can also fill its ammunition.
    const stock = heldItem(item);
    if (stock == null) return { status: "unavailable" };
    if (stock > 0) {
        return { status: stock > before || strength?.status === "applied" ? "applied" : "already_applied", before, after: stock };
    }
    return grantItem(item, 1, id, stock);
}

async function removeInventoryAmmo(item: string, flag: string, before: number): Promise<Result> {
    if (before === 0 && game.flags.get(flag) === 0) return { status: "already_applied", before, after: 0 };
    if (before > 0) {
        if (!items.remove(item, { count: before })) return { status: "unavailable", retry: true };
        await nextPlayFrame();
    }
    if (heldItem(item) !== 0) return { status: "unconfirmed", before };
    if (game.flags.get(flag) !== 0) {
        if (!game.flags.set(flag, 0)) return { status: before > 0 ? "unconfirmed" : "unavailable", ...(before === 0 && { retry: true }) };
        await nextPlayFrame();
    }
    return { status: game.flags.get(flag) === 0 && heldItem(item) === 0 ? "applied" : "unconfirmed", before, after: 0 };
}

async function removeLastBombBag(bag: string, count: number, contents: string[]): Promise<Result> {
    // The final bag has no capacity. Clear its remaining contents after the game confirms the removal.
    const status = await removeFinalCapacity(contents, heldItem, async () => {
        if (!items.remove(bag, { count })) return "unavailable";
        await nextPlayFrame();
        return items.held(bag) === 0 ? "applied" : "unconfirmed";
    }, async (item, stock) => {
        const flag = acquisitionFlag(item);
        if (flag && game.flags.has(flag)) {
            const result = await removeInventoryAmmo(item, flag, stock);
            return result.status === "applied" || result.status === "already_applied";
        }
        if (stock > 0) {
            if (!items.remove(item, { count: stock })) return false;
            await nextPlayFrame();
            return heldItem(item) === 0;
        }
        return true;
    });
    return { status };
}

function editInventory(args: Arguments, id: string): Effect {
    const { slot, variant, add } = args;
    if (slot === undefined || variant === undefined || typeof add !== "boolean") return { status: "invalid_input" };
    const item = INVENTORY_SLOTS[slot]?.[variant];
    if (!item) return { status: "invalid_input" };
    if (hasTemporaryRemoval(slot)) return { status: "unavailable", reason: "temporary_item_removal" };
    const capacity = capacityFor(item);
    const key = capacity ?? slot;
    if (pendingInventoryChanges.has(key)) return { status: "unavailable", reason: "inventory_change_pending" };
    const before = heldItem(item);
    if (before == null) return { status: "unavailable" };
    if (add) return runInventoryChange(key, () => grantInventoryItem(item, id, before, capacity));
    const flag = acquisitionFlag(item);
    if (flag && game.flags.has(flag)) return runInventoryChange(key, () => removeInventoryAmmo(item, flag, before));
    return removeItem(item, before, before);
}

function changeUpgrade(args: Arguments, id: string, manual = false): Effect {
    const capacity = CAPACITIES.get(args.name ?? "");
    const levels = capacity ? [null, ...capacity.bags] : UPGRADES.get(args.name ?? "");
    if (!levels || typeof args.add !== "boolean") return { status: "invalid_input" };
    const held = levels.map(name => name === null ? 0 : items.held(name));
    if (held.some(value => value == null)) return { status: "unavailable", retry: true };
    const level = Math.max(0, held.findLastIndex(value => (value ?? 0) > 0));
    if (capacity) {
        if (pendingInventoryChanges.has(capacity)) return { status: "unavailable", reason: "inventory_change_pending" };
        const temporary = INVENTORY_SLOTS.some((names, slot) =>
            names.some(item => capacity.contents.includes(item)) && hasTemporaryRemoval(slot));
        if (temporary && (!args.add || level > 0)) return { status: "unavailable", reason: "temporary_item_removal" };
        if (!args.add && level === 1 && args.name !== "bomb_bag") {
            for (const item of capacity.contents) {
                const count = heldItem(item);
                if (count == null) return { status: "unavailable" };
                const flag = acquisitionFlag(item);
                if (count > 0 || (flag && game.flags.has(flag) && game.flags.get(flag) > 0)) {
                    return { status: "unavailable", reason: "capacity_in_use" };
                }
            }
        }
    }
    if (args.add) {
        const next = levels[level + 1];
        if (manual && args.name === "bomb_bag" && capacity) {
            return runInventoryChange(capacity, async () => {
                const strength = await ensureBombStrength(id);
                if (!next || (strength.status !== "applied" && strength.status !== "already_applied")) return strength;
                return grantItem(next, 1, id, 0);
            });
        }
        if (!next) return { status: "already_applied" };
        const grant = () => grantItem(next, 1, id, 0);
        return capacity ? runInventoryChange(capacity, grant) : grant();
    }

    const current = levels[level];
    if (!current) return { status: "already_applied" };
    if (capacity && args.name === "bomb_bag" && level === 1) {
        return runInventoryChange(capacity, () => removeLastBombBag(current, held[level] ?? 1, capacity.contents));
    }
    const previous = levels[level - 1];
    if (!previous || (held[level - 1] ?? 0) > 0) {
        return removeItem(current, held[level] ?? 1, held[level] ?? 1);
    }
    // Let the game give the preceding tier before taking the current one.
    const downgrade = async (): Promise<Result> => {
        const grant = await grantItem(previous, 1, id, 0);
        if (grant.status !== "applied" && grant.status !== "already_applied") return grant;
        const oldCount = items.held(current);
        if (oldCount === 0) return { status: "applied" };
        if (!oldCount || !items.remove(current, { count: oldCount })) return { status: "unconfirmed" };
        await nextPlayFrame();
        return { status: items.held(current) === 0 ? "applied" : "unconfirmed" };
    };
    return capacity ? runInventoryChange(capacity, downgrade) : downgrade();
}

export function applyEffect(action: string, args: Arguments, id: string): Effect {
    if (action === "link_special_status" && (args.add === false || args.choice === "hyper enemies")) {
        return applyLinkSpecial(args.choice, args.add);
    }
    if (action === "special_spawn") return specialSpawn(args.choice, id);
    if (action === "teleport" || action === "teleport_spot") return teleport(args.choice);
    if (action === "teleport_region") return teleport(args.name, true);
    if (game.state().mode !== "play") return { status: "unavailable" };
    switch (action) {
        case "unequip_all_slots":
            return swordRequestPending
                ? { status: "unavailable", reason: "inventory_change_pending" }
                : unequipAllSlots();
        case "quarter_heart":
            return observe(applyQuarterHeart(life(), changes => player.set(changes)), life, QUARTER_HEART);
        case "kill_link":
            return killLink();
        case "heart_give_permanent":
            return giveHeartContainer();
        case "heart_capacity":
            return changeHeartCapacity(args.choice, false);
        case "heart_remove_permanent":
            return changeHeartCapacity(undefined, true);
        case "heart_fill": {
            const playerState = player.state();
            if (!playerState?.life) return { status: "unavailable" };
            const targets = new Map([["full", playerState.maxLife], ["half", 2], ["quarter", 1]]);
            if (args.choice === "empty") return killLink();
            const target = targets.get(args.choice ?? "");
            if (target == null) return { status: "invalid_input" };
            return changeNumber(life, value => player.set({ life: value }), Math.min(target, playerState.maxLife));
        }
        case "rupees_delta": {
            const state = player.state();
            const amount = args.amount;
            if (typeof amount !== "number" || !Number.isInteger(amount)) return { status: "invalid_input" };
            if (state?.rupees == null || (amount > 0 && state.maxRupees == null)) return { status: "unavailable", retry: true };
            const ceiling = amount > 0 ? state.maxRupees ?? 0 : 999;
            const target = Math.max(0, Math.min(ceiling, 999, state.rupees + amount));
            return changeNumber(() => player.state()?.rupees, value => player.set({ rupees: value }), target);
        }
        case "magic_fill": {
            if (!player.state()?.life) return { status: "unavailable" };
            if (!game.flags.has(MAGIC) || !game.flags.has(MAGIC_MAX)) return { status: "unsupported" };
            const maximum = game.flags.get(MAGIC_MAX);
            if (maximum <= 0) return { status: "unavailable", reason: "magic_unavailable" };
            const targets = new Map([["full", maximum], ["half", Math.floor(maximum / 2)], ["empty", 0]]);
            const target = targets.get(args.choice ?? "");
            if (target == null) return { status: "invalid_input" };
            return changeNumber(() => game.flags.get(MAGIC), value => game.flags.set(MAGIC, value), target);
        }
        case "magic_capacity":
            return changeMagicCapacity(args.choice);
        case "ammo": {
            const item = AMMO.get(args.name ?? "");
            if (!item || (args.amount !== 10 && args.amount !== -10)) return { status: "invalid_input" };
            if (isTemporarilyRemoved(item)) return { status: "unavailable", reason: "temporary_item_removal" };
            const before = heldItem(item);
            if (before == null) return { status: "unavailable", retry: true };
            const capacity = capacityFor(item);
            if (!capacity) return { status: "unsupported" };
            if (pendingInventoryChanges.has(capacity)) return { status: "unavailable", reason: "inventory_change_pending" };
            if (args.amount < 0) return removeItem(item, Math.min(10, before), before);
            const limit = capacityLimit(capacity);
            if (limit == null) return { status: "unavailable" };
            if (!limit) return { status: "unavailable", reason: "ammo_capacity_required" };
            const count = Math.min(10, limit - before);
            if (count <= 0) return { status: "already_applied", before, after: before };
            return runInventoryChange(capacity, () => grantItem(item, count, id, before));
        }
        case "quest_status": {
            const item = QUEST.get(args.name ?? "");
            if (!item || typeof args.add !== "boolean") return { status: "invalid_input" };
            const before = items.held(item);
            if (before == null) return { status: "unavailable", retry: true };
            if (args.add) return before > 0 ? { status: "already_applied" } : grantItem(item, 1, id, before);
            return removeItem(item, before, before);
        }
        case "item_toggle": {
            const capacity = args.slot === undefined ? undefined : capacityFor(INVENTORY_SLOTS[args.slot]?.[0] ?? "");
            if (capacity && pendingInventoryChanges.has(capacity)) {
                return { status: "unavailable", reason: "inventory_change_pending" };
            }
            return toggleItem(args.slot, id);
        }
        case "inventory_edit":
            return editInventory(args, id);
        case "equipment_toggle":
            return toggleEquipment(args.choice, id);
        case "sword_mode":
            return equipSword(args.choice, id);
        case "upgrade":
            return changeUpgrade(args, id);
        case "inventory_upgrade":
            return changeUpgrade(args, id, true);
        case "link_special_status":
            return applyLinkSpecial(args.choice, args.add);
        case "link_status":
            return applyLinkStatus(args.choice);
        default:
            return { status: "unsupported" };
    }
}
