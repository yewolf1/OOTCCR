export type Result = { status: string; before?: number; after?: number; reason?: string; destination?: string; retry?: boolean };
export const QUARTER_HEART = 1;

export function applyQuarterHeart(
    life: number | null | undefined, write: (changes: { life: number }) => boolean,
): Result {
    if (life == null || life < 1) return { status: "unavailable", reason: "player_unavailable" };
    if (life === QUARTER_HEART) return { status: "already_applied", before: life, after: life };
    const accepted = write({ life: QUARTER_HEART });
    return accepted
        ? { status: "pending", before: life }
        : { status: "unavailable", before: life, reason: "write_not_accepted" };
}
