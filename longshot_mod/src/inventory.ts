import game from "longshot/game";
import items from "longshot/items";

export const FIRST_BOTTLE_SLOT = 18;
export const BOTTLES = ["BottleA", "BottleB", "BottleC", "BottleD"] as const;

// Slot and variant order matches ITEM_SLOTS in the desktop inventory editor.
export const INVENTORY_SLOTS: readonly (readonly string[])[] = [
    ["Item_DekuStick"], ["Item_DekuNut"], ["Item_Bomb"], ["Weapon_Range_Bow"],
    ["Item_Arrow_Fire"], ["Item_DinFire"], ["Weapon_Range_SlingShot"],
    ["Item_Ocarina_Fairy", "Item_Ocarina_Time"], ["Item_Bombchu"],
    ["Item_Hookshot", "Item_Longshot"], ["Item_Arrow_Ice"], ["Item_FaroreWind"],
    ["Item_Boomerang"], ["Item_GlassTruth"], ["Item_MagicBean"], ["Item_Hammer"],
    ["Item_Arrow_Light"], ["Item_NayruLove"],
    ...BOTTLES.map(bottle => [bottle]),
    [
        "Item_PocketEgg", "Item_PocketCucco", "Item_CojiroCucco", "Item_OddMushroom", "Item_OddPowder",
        "Item_PoacherSaw", "Item_BrokenSword", "Item_Prescription", "Item_EyeballFrog", "Item_EyeDrop", "Item_ClaimCheck",
    ],
    [
        "Item_WeirdEgg", "Item_AlarmCucco", "Item_ZeldaLetter",
        "Armor_Child_Mask_Keaton", "Armor_Child_Mask_Skull", "Armor_Child_Mask_Spooky", "Armor_Child_Mask_Bunny",
        "Armor_Child_Mask_Goron", "Armor_Child_Mask_Zora", "Armor_Child_Mask_Gerudo", "Armor_Child_Mask_Truth",
    ],
];

const AMMO = new Set([
    "Item_DekuStick", "Item_DekuNut", "Item_Bomb", "Item_Bombchu", "Item_Arrow_Normal", "Item_DekuSeed",
]);

export const CAPACITIES = new Map([
    ["sticks", { bags: ["Item_StickBag_Small", "Item_StickBag_Medium", "Item_StickBag_Large"], limits: [0, 10, 20, 30],
        contents: ["Item_DekuStick"] }],
    ["nuts", { bags: ["Item_NutBag_Small", "Item_NutBag_Medium", "Item_NutBag_Large"], limits: [0, 20, 30, 40],
        contents: ["Item_DekuNut"] }],
    ["bomb_bag", { bags: ["Item_BombBag_Small", "Item_BombBag_Medium", "Item_BombBag_Large"], limits: [0, 20, 30, 40],
        contents: ["Item_Bomb", "Item_Bombchu"] }],
    ["quiver", { bags: ["Item_Quiver_Small", "Item_Quiver_Medium", "Item_Quiver_Large"], limits: [0, 30, 40, 50],
        contents: ["Weapon_Range_Bow", "Item_Arrow_Normal"] }],
    ["bullet_bag", { bags: ["Item_BulletBag_Small", "Item_BulletBag_Medium", "Item_BulletBag_Large"], limits: [0, 30, 40, 50],
        contents: ["Weapon_Range_SlingShot", "Item_DekuSeed"] }],
]);

export type Capacity = NonNullable<ReturnType<typeof CAPACITIES.get>>;

export function capacityFor(item: string): Capacity | undefined {
    for (const capacity of CAPACITIES.values()) {
        if (capacity.contents.includes(item)) return capacity;
    }
}

export function capacityLimit(capacity: Capacity): number | null {
    const held = capacity.bags.map(bag => items.held(bag));
    if (held.some(count => count == null)) return null;
    return capacity.limits[held.findLastIndex(count => (count ?? 0) > 0) + 1];
}

export function acquisitionFlag(item: string): string | undefined {
    // Arrows and seeds use the bow and slingshot's inventory slots.
    if (!AMMO.has(item) || item === "Item_Arrow_Normal" || item === "Item_DekuSeed") return;
    return `IsGet.${item}`;
}

export function heldItem(item: string): number | null {
    if (AMMO.has(item)) {
        const stock = `PouchData.${item}.StockNum`;
        if (game.flags.has(stock)) return game.flags.get(stock);
    }
    return items.held(item);
}
