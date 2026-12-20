import type { Result } from "./health.ts";

export async function advanceSpawnBatch(
    completed: Set<number>, count: number, spawn: (index: number) => Promise<boolean>,
): Promise<Result> {
    const remaining = Array.from({ length: count }, (_, index) => index).filter(index => !completed.has(index));
    const results = await Promise.allSettled(remaining.map(spawn));
    let uncertain = false;
    results.forEach((result, index) => {
        if (result.status === "fulfilled") {
            if (result.value) completed.add(remaining[index]);
        } else if (result.reason?.name !== "LimitError") {
            uncertain = true;
        }
    });
    if (completed.size === count) return { status: "applied", before: count, after: count };
    if (uncertain) return { status: completed.size ? "partial" : "unconfirmed", before: count, after: completed.size };
    return { status: "unavailable", reason: "spawn_capacity_pending", before: count, after: completed.size };
}
