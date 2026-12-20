import { version } from "longshot";
import { exists, text } from "longshot/files";
import { update } from "longshot/game";
import { info, warn } from "longshot/log";
import { pad } from "longshot/input";
import storage from "longshot/storage";
import { every } from "longshot/time";
import player from "longshot/player";
import actors from "longshot/actors";
import { canRepeatObservation, effectResource, isBlockingBehaviour, shouldRetry } from "./action-retry.ts";
import { applyEffect, inventoryResource, type Observation } from "./effects.ts";
import { expireHeartCapacity, trackHeartSaves } from "./heart-capacity.ts";
import type { Result } from "./health.ts";
import { updateLinkEffects } from "./link-status.ts";
import { restoreMagicCapacity } from "./magic-capacity.ts";
import { restoreEquipment } from "./temporary-equipment.ts";
import { restoreItems, updateTemporaryItems } from "./temporary-items.ts";
import { updateUnequip } from "./temporary-unequip.ts";
import { configureStableHost } from "./stable-host.ts";
import { gameMode } from "./game-mode.ts";

type Request = {
    id: string; effect_id: string; session: string; expires_at: number;
    action: string; arguments: Parameters<typeof applyEffect>[1];
};

const session = Math.random().toString(36).slice(2);
let saveGeneration = 0;
const queueSession = () => `${session}:${saveGeneration}`;
configureStableHost(session);
const requestFile = "request.json";
const ready = () => info("OOTCCR_READY " + JSON.stringify({
    session, queueSession: queueSession(), longshot: version.longshot, api: version.api,
    protocol: 17, heartHost: true, mode: gameMode(),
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
let lastReply: Result | undefined;
let lastExpiry = 0;
type Work = { effectId: string; resource: string; action: string; replyId?: string;
    observation?: { change: Observation; elapsed: number; lastSample?: number; matchedAt?: number; changed?: boolean } };
const active = new Map<string, Work>();
const completed = new Map<string, Result>();
let heartRestoreFailed = false;
let selectorHeldUntil = 0;
let lastMode = gameMode();
let loadedSlot: number | null = null;

function resetQueue() {
    saveGeneration++;
    active.clear();
    completed.clear();
    request = undefined;
    lastId = lastReply = undefined;
    ready();
}

storage.save.loaded.on(({ slot }) => {
    // Older builds can report an empty slot during a long pause.
    if (slot === null || slot === loadedSlot) return;
    loadedSlot = slot;
    resetQueue();
});

// The native item selector holds L or R without changing the engine's play mode.
pad.intercept(({ buttons }) => {
    if (buttons.l || buttons.r) selectorHeldUntil = Date.now() + 150;
});

every(0.5, () => {
    if (reading || request || !exists(requestFile)) return;
    reading = true;
    text(requestFile).then(raw => {
        const next: Request = JSON.parse(raw);
        if (next.session !== queueSession() || next.expires_at <= Date.now()) return;
        if (next.id === lastId) {
            if (lastReply && next.expires_at > lastExpiry) {
                lastExpiry = next.expires_at;
                acknowledge(next.id, lastReply);
            }
            return;
        }
        request = next;
    }).catch(() => {
        // A missing file means no request is waiting.
    }).finally(() => { reading = false; });
});

function acknowledge(id: string, result: Result) {
    if (id === lastId) lastReply = result;
    info("OOTCCR_RESULT " + JSON.stringify({ id, ...result }));
}

function finish(current: Work, result: Result) {
    if (active.get(current.effectId) !== current) return;
    active.delete(current.effectId);
    if (shouldRetry(result)) result = { status: "deferred", reason: result.reason ?? result.status };
    if (current.replyId) acknowledge(current.replyId, result);
    if (result.status !== "deferred") {
        // A later poll can recover the result even if the bridge missed its acknowledgement.
        completed.set(current.effectId, result);
    }
}

function handleResult(current: Work, result: Result | Observation) {
    if ("read" in result) {
        current.observation = { change: result, elapsed: 0 };
    } else {
        finish(current, result);
    }
}

function blockedReason() {
    try {
        const state = player.state();
        if (gameMode() !== "play" || !state?.life || !state.position) return "game_busy";
        if (Date.now() < selectorHeldUntil) return "quick_inventory";
        const link = actors.list({ type: "Player", limit: 1 })[0];
        if (!link || isBlockingBehaviour(link.behaviour)) return "player_busy";
    } catch {
        return "game_busy";
    }
}

function restoreExpiredHearts(): boolean {
    try {
        const writing = expireHeartCapacity();
        heartRestoreFailed = false;
        return writing;
    } catch (error) {
        if (!heartRestoreFailed) warn("OOTCCR: la restauration des cœurs attend le jeu : " + String(error));
        heartRestoreFailed = true;
        return true;
    }
}

function observe(current: Work, observation: NonNullable<Work["observation"]>, blocked: boolean, now: number) {
    const { change } = observation;
    let value: number | null | undefined;
    if (!blocked) {
        try { value = change.read(); } catch { /* The counter can disappear during a transition. */ }
    }
    if (value == null) {
        observation.lastSample = observation.matchedAt = undefined;
        return;
    }
    if (observation.lastSample !== undefined) observation.elapsed += Math.min(now - observation.lastSample, 250);
    observation.lastSample = now;
    if (value !== change.result.before) observation.changed = true;
    if (value === change.target) {
        observation.matchedAt ??= now;
        if (now - observation.matchedAt >= 250) {
            finish(current, { status: "applied", before: change.result.before, after: value });
        }
        return;
    }
    observation.matchedAt = undefined;
    if (!observation.changed && observation.elapsed >= 3_000 &&
        canRepeatObservation(current.action, change.result.before, value)) {
        finish(current, { status: "deferred", reason: "change_not_observed" });
    } else if (observation.elapsed >= 10_000) {
        finish(current, { status: "unconfirmed", before: change.result.before, after: value });
    }
}

update.on(() => {
    const mode = gameMode();
    if (mode === "title" && lastMode !== "title") {
        loadedSlot = null;
        resetQueue();
    }
    lastMode = mode;
    const now = Date.now();
    const blocked = active.size || request ? blockedReason() : undefined;
    for (const current of active.values()) {
        if (current.observation) observe(current, current.observation, !!blocked, now);
    }
    const activeResources = new Set(Array.from(active.values(), current => current.resource));
    const restoringHearts = !activeResources.has("health") && !blocked && restoreExpiredHearts();
    const next = request;
    request = undefined;
    if (!next) return;
    const { id, action, arguments: args } = next;
    if (lastId !== id) lastReply = undefined;
    lastId = id;
    lastExpiry = next.expires_at;
    if (next.expires_at <= now) return;
    const effectId = next.effect_id ?? id;
    const previous = completed.get(effectId);
    if (previous) return acknowledge(id, previous);
    const group = effectResource(action);
    const resource = group === "inventory" ? inventoryResource(action, args ?? {}) : group;
    const reason = blocked ?? (active.has(effectId) || activeResources.has(resource) || (resource === "health" && restoringHearts)
        ? "effect_pending" : undefined);
    if (reason) return acknowledge(id, { status: "deferred", reason });
    const current: Work = { effectId, resource, action, replyId: id };
    active.set(effectId, current);
    try {
        const result = applyEffect(action, args ?? {}, effectId);
        if (result instanceof Promise) {
            result.then(value => handleResult(current, value), () => finish(current, { status: "unconfirmed" }));
        } else {
            handleResult(current, result);
        }
    } catch (error) {
        finish(current, { status: "refused", reason: error instanceof Error ? error.message : undefined });
    }
    if (active.has(effectId)) {
        // A native request may outlive this exchange. Keep it running and let unrelated redeems proceed.
        current.replyId = undefined;
        acknowledge(id, { status: "deferred", reason: "effect_pending" });
    }
});
