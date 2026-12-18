import { version } from "longshot";
import { exists, text } from "longshot/files";
import game, { update } from "longshot/game";
import { info } from "longshot/log";
import { after, every } from "longshot/time";
import { applyEffect, type Observation } from "./effects.ts";
import { expireHeartCapacity, trackHeartSaves } from "./heart-capacity.ts";
import type { Result } from "./health.ts";
import { updateLinkEffects } from "./link-status.ts";
import { restoreMagicCapacity } from "./magic-capacity.ts";
import { restoreEquipment } from "./temporary-equipment.ts";
import { restoreItems, updateTemporaryItems } from "./temporary-items.ts";
import { updateUnequip } from "./temporary-unequip.ts";
import { configureStableHost } from "./stable-host.ts";

type Request = {
    id: string; session: string; expires_at: number;
    action: string; arguments: Parameters<typeof applyEffect>[1];
};

const session = Math.random().toString(36).slice(2);
configureStableHost(session);
const requestFile = "request.json";
const ready = () => info("OOTCCR_READY " + JSON.stringify({
    session, longshot: version.longshot, api: version.api, protocol: 14, heartHost: true, mode: game.state().mode,
}));
ready();
every(2, ready);
every(1, restoreItems);
every(0.5, restoreEquipment);
update.on(updateTemporaryItems);
every(0.25, updateLinkEffects);
every(0.25, updateUnequip);
every(1, restoreMagicCapacity);
every(0.25, trackHeartSaves);

let reading = false;
let request: Request | undefined;
let lastId: string | undefined;
let pending: { id: string; change: Observation; deadline: number } | undefined;

every(0.15, () => {
    if (reading || request || pending || !exists(requestFile)) return;
    reading = true;
    text(requestFile).then(raw => {
        const next: Request = JSON.parse(raw);
        if (next.session === session && next.id !== lastId && next.expires_at > Date.now()) {
            request = next;
        }
    }).catch(() => {
        // A missing file means no request is waiting.
    }).finally(() => { reading = false; });
});

function acknowledge(id: string, result: Result) {
    info("OOTCCR_RESULT " + JSON.stringify({ id, ...result }));
}

function acknowledgeGrant(id: string, grant: Promise<Result>) {
    let reported = false;
    const report = (result: Result) => {
        if (reported) return;
        reported = true;
        acknowledge(id, result);
    };
    const timer = after(2.5, () => report({ status: "queued" }));
    grant.then(report, () => report({ status: "refused" })).finally(() => timer.off());
}

update.on(() => {
    if (pending) {
        const { id, change, deadline } = pending;
        let current: number | null | undefined;
        try {
            current = change.read();
        } catch {
            // Some counters cannot be read during a transition.
        }
        if (current === change.target) {
            acknowledge(id, { status: "applied", before: change.result.before, after: current });
            pending = undefined;
        } else if (Date.now() >= deadline) {
            acknowledge(id, { status: "unconfirmed", before: change.result.before, after: current ?? undefined });
            pending = undefined;
        }
    }

    if (pending || expireHeartCapacity() || !request) return;
    const { id, expires_at, action, arguments: args } = request;
    request = undefined;
    lastId = id;
    if (expires_at <= Date.now()) return;

    try {
        const result = applyEffect(action, args ?? {}, id);
        if (result instanceof Promise) {
            if (action === "teleport" || action === "teleport_spot" || action === "teleport_region" || action === "link_status"
                || action === "heart_capacity" || action === "heart_remove_permanent" || action === "unequip_all_slots"
                || action === "sword_mode") {
                result.then(value => acknowledge(id, value), () => acknowledge(id, { status: "refused" }));
            } else {
                acknowledgeGrant(id, result);
            }
        } else if ("read" in result) {
            pending = { id, change: result, deadline: Date.now() + 2_500 };
        } else {
            acknowledge(id, result);
        }
    } catch (error) {
        acknowledge(id, { status: "refused", reason: error instanceof Error ? error.message : undefined });
    }
});
