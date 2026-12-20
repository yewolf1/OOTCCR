import game from "longshot/game";
import player from "longshot/player";
import storage from "longshot/storage";
import type { Effect } from "./effects.ts";

export const MAGIC = "PlayerStatus.MP";
export const MAGIC_MAX = "PlayerStatus.MPMax";
const DISABLED = "magic-capacity-disabled";
const NEVERMORE = "magic-capacity-nevermore";
const DURATION = 120_000;
const TIER = new Map([["normal", 240], ["double", 480], ["nevermore", 0]]);
type Snapshot = { maximum: number; magic: number; until: number };

function snapshot(): Snapshot | null {
    return storage.save.get(DISABLED) as Snapshot | null;
}

export function changeMagicCapacity(choice: string | undefined): Effect {
    if (!player.state()?.life) return { status: "unavailable" };
    if (!game.flags.has(MAGIC) || !game.flags.has(MAGIC_MAX)) return { status: "unsupported" };

    const before = game.flags.get(MAGIC_MAX);
    const disabled = snapshot();
    const target = choice === "none" ? 0 : TIER.get(choice ?? "");
    if (target === undefined) return { status: "invalid_input" };
    if (choice === "none" && !disabled && before === 0) return { status: "already_applied", before, after: 0 };
    const current = game.flags.get(MAGIC);
    if (before !== target && !game.flags.set(MAGIC_MAX, target)) return { status: "unavailable", retry: true };
    if (current > target) game.flags.set(MAGIC, target);

    if (choice === "none") {
        storage.save.set(DISABLED, {
            maximum: disabled?.maximum ?? before,
            magic: disabled?.magic ?? current,
            until: Math.max(Date.now(), disabled?.until ?? 0) + DURATION,
        });
    } else {
        storage.save.remove(DISABLED);
        storage.save.set(NEVERMORE, choice === "nevermore" ? true : null);
    }

    return {
        result: { status: "pending", before },
        read: () => game.flags.get(MAGIC_MAX), target,
    };
}

export function restoreMagicCapacity() {
    if (game.state().mode !== "play" || !player.state()?.life) return;
    const disabled = snapshot();
    const nevermore = storage.save.has(NEVERMORE);
    if (!disabled && !nevermore) return;
    const maximum = game.flags.get(MAGIC_MAX);
    const current = game.flags.get(MAGIC);
    if (nevermore || (disabled && Date.now() < disabled.until)) {
        if (maximum !== 0) game.flags.set(MAGIC_MAX, 0);
        if (current !== 0) game.flags.set(MAGIC, 0);
        return;
    }

    if (!disabled) return;
    const target = Math.min(disabled.maximum, disabled.magic);
    if (maximum === disabled.maximum && current === target) {
        storage.save.remove(DISABLED);
        return;
    }
    if (maximum !== disabled.maximum) game.flags.set(MAGIC_MAX, disabled.maximum);
    if (current !== target) game.flags.set(MAGIC, target);
}
