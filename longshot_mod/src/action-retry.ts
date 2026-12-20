import type { Result } from "./health.ts";

// These require a compatible build or a game restart, so waiting in this session cannot help.
const sessionRequirements = new Set([
    "heart_capacity_build", "native_equipment_build", "spawn_content_restart",
]);

export function isTemporaryLimit(error: unknown): boolean {
    return typeof error === "object" && error !== null && "name" in error && error.name === "LimitError";
}

export function isBlockingBehaviour(behaviour: string | null | undefined): boolean {
    return !!behaviour && /^(?:Interrupt|Evt)?(?:Talk|Conversation|Cutscene|Dialog|Message|Demo|GetItem|ItemGet|ReceiveItem|Ocarina|Warp|Transition|Frozen|Paralyze|Death|Dead|GameOver)(?:$|[A-Z_])/i.test(behaviour)
        || !!behaviour && /^BreakFrozen/i.test(behaviour);
}

export function effectResource(action: string): string {
    switch (action) {
        case "rupees_delta":
            return "rupees";
        case "quest_status":
            return "quest";
        case "magic_fill":
        case "magic_capacity":
            return "magic";
        case "kill_link":
        case "quarter_heart":
        case "heart_fill":
        case "heart_capacity":
        case "heart_give_permanent":
        case "heart_remove_permanent":
        case "link_status":
            return "health";
        case "teleport":
        case "teleport_region":
        case "teleport_spot":
        case "special_spawn":
        case "link_special_status":
            return "world";
        default:
            return "inventory";
    }
}

export function shouldRetry(result: Result): boolean {
    if (result.status === "applied" || result.status === "already_applied" || result.status === "partial") return false;
    if (result.status === "invalid_input" || result.status === "unsupported") return false;
    if (result.status === "unavailable") return !sessionRequirements.has(result.reason ?? "");
    return result.retry === true;
}

// Repeating these writes is safe only while their original value is still observed.
export function canRepeatObservation(action: string, before: number | undefined, current: number | null | undefined): boolean {
    return before !== undefined && current === before && [
        "quarter_heart", "heart_fill", "rupees_delta", "magic_fill", "item_toggle",
        "inventory_edit", "inventory_upgrade", "upgrade", "quest_status", "ammo",
    ].includes(action);
}
