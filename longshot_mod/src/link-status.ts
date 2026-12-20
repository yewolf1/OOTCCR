import actors from "longshot/actors";
import game from "longshot/game";
import input from "longshot/input";
import player from "longshot/player";
import { after, now } from "longshot/time";
import type { Effect } from "./effects.ts";
import type { Result } from "./health.ts";
import { spawnActor } from "./spawn-actor.ts";

type Link = ReturnType<typeof actors.list>[number];

const DURATION = 120_000;
let reversedUntil = 0;
let invisibleUntil = 0;
let hyperUntil = 0;
let reverseFilter: ReturnType<typeof input.pad.intercept> | undefined;
let hidden: Link | undefined;
const accelerated = new Map<string, Link>();
let childFreezeFilter: ReturnType<typeof input.pad.intercept> | undefined;
let childFreezeTimer: ReturnType<typeof game.after> | undefined;

function stopChildFreeze() {
    childFreezeTimer?.off();
    childFreezeTimer = undefined;
    childFreezeFilter?.off();
    childFreezeFilter = undefined;
}

function freezeChildMovement() {
    childFreezeFilter ??= input.pad.intercept(draft => {
        if (game.state().mode !== "play") return;
        draft.left = { x: 0, y: 0 };
        draft.buttons = {
            ...draft.buttons,
            a: false, b: false, x: false, y: false, zr: false,
            dpadUp: false, dpadDown: false, dpadLeft: false, dpadRight: false,
        };
    });
    childFreezeTimer?.off();
    childFreezeTimer = game.after(1.2, stopChildFreeze);
}

game.mapLoading.on(stopChildFreeze);

export async function applyLinkStatus(choice: string | undefined): Promise<Result> {
    if (choice !== "burn" && choice !== "shock" && choice !== "freeze") return { status: "unsupported" };
    const state = player.state();
    const scene = game.state();
    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (!state?.position || !state.life || !link?.rotation) return { status: "unavailable", reason: "player_unavailable" };
    const { x, y, z } = state.position;
    const yaw = link.rotation.yaw * Math.PI / 180;
    const sources = { burn: "Obj_Fire_A_01", shock: "Enemy_Biri", freeze: "Twinrova_Bullet_IceField" };
    const offset = choice === "freeze" ? 0 : 0.12;

    const hits = new Map<string, string | null>();
    const damage = actors.damaged.on(event => {
        if (event.type === "Player" && event.sourceKey) hits.set(event.sourceKey, event.damageType);
    });
    let hazard: string | null = null;
    try {
        hazard = await spawnActor({
            type: sources[choice],
            position: { x: x + Math.sin(yaw) * offset, y: y + (choice === "freeze" ? 0.15 : 0.18), z: z + Math.cos(yaw) * offset },
            ...(choice === "freeze" ? {} : { rotation: { yaw: link.rotation.yaw + 180, pitch: 0, roll: 0 } }),
        });
        if (!hazard) return { status: "refused", retry: true };
        let remaining = choice === "freeze" ? 16 : 7;
        do {
            await new Promise<void>(resolve => after(0.1, resolve));
            const current = game.state();
            if (current.map !== scene.map || current.mode === "title") return { status: "unconfirmed" };
            if (current.mode !== "play") continue;
            remaining--;
            if (!hits.has(hazard)) continue;
            const behaviour = actors.info(link.actor)?.behaviour;
            if (choice === "burn" && hits.get(hazard) === "fire") return { status: "applied" };
            if (choice === "shock" && behaviour === "InterruptParalyze") return { status: "applied" };
            if (choice === "freeze" && (behaviour === "InterruptFrozen" || behaviour === "BreakFrozen")) {
                return { status: "applied" };
            }
            if (choice === "freeze" && scene.age === "child" && game.state().map === scene.map && player.state()?.life) {
                freezeChildMovement();
                return { status: "applied", reason: "child_freeze_movement" };
            }
        } while (remaining > 0);
        const current = player.state();
        const behaviour = actors.info(link.actor)?.behaviour;
        // A retry is safe only when no hit or change of Link's state was observed.
        const retry = hits.size === 0 && current?.life === state.life && behaviour === link.behaviour
            && game.state().map === scene.map && game.state().mode === "play";
        return { status: "unconfirmed", ...(retry && { retry: true }) };
    } finally {
        damage.off();
        if (hazard) actors.remove(hazard);
    }
}

function extend(deadline: number): number {
    return Math.max(deadline, now()) + DURATION;
}

function stopReverse() {
    reverseFilter?.off();
    reverseFilter = undefined;
    reversedUntil = 0;
}

function updateHyperEnemies() {
    for (const [key, enemy] of accelerated) {
        if (!actors.alive(enemy.actor)) accelerated.delete(key);
    }
    if (now() >= hyperUntil) {
        hyperUntil = 0;
        for (const enemy of accelerated.values()) actors.clearAnimRate(enemy.actor, { slot: actors.animSlots.body });
        accelerated.clear();
        return;
    }
    if (game.state().mode !== "play") return;
    for (const enemy of actors.list({ typePrefix: "Enemy_", limit: 64 })) {
        if (accelerated.has(enemy.key) || accelerated.size >= 64) continue;
        try {
            if (actors.setAnimRate(enemy.actor, actors.animSlots.body, 2)) accelerated.set(enemy.key, enemy);
        } catch {
            // A slot already controlled by another mod stays under that mod's control.
        }
    }
}

function reverse(enabled: boolean): Effect {
    if (!enabled) {
        stopReverse();
        return { status: "applied" };
    }
    if (!reverseFilter) {
        reverseFilter = input.pad.intercept(draft => {
            if (now() < reversedUntil && game.state().mode === "play") {
                draft.left = { x: -draft.left.x, y: -draft.left.y };
            }
        });
    }
    reversedUntil = extend(reversedUntil);
    return { status: "applied" };
}

function setInvisible(enabled: boolean): Effect {
    if (!enabled) {
        invisibleUntil = 0;
        if (!hidden || !actors.alive(hidden.actor)) {
            hidden = undefined;
            return { status: "already_applied" };
        }
        const { actor } = hidden;
        const accepted = actors.setVisible(actor, true);
        return accepted
            ? {
                result: { status: "pending" }, target: 1,
                read: () => Number(actors.info(actor)?.visible === true),
            }
            : { status: "unavailable", retry: true };
    }

    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (!link || link.visible == null) return { status: "unavailable" };
    if (!link.visible) {
        invisibleUntil = extend(invisibleUntil);
        return { status: hidden?.key === link.key ? "applied" : "already_applied" };
    }
    if (!actors.setVisible(link.actor, false)) return { status: "unavailable" };
    hidden = link;
    invisibleUntil = extend(invisibleUntil);
    return {
        result: { status: "pending" }, target: 1,
        read: () => Number(actors.info(link.actor)?.visible === false),
    };
}

export function updateLinkEffects() {
    if (reversedUntil && now() >= reversedUntil) stopReverse();
    if (hyperUntil || accelerated.size) updateHyperEnemies();
    if (hidden && !actors.alive(hidden.actor)) hidden = undefined;
    if (game.state().mode !== "play") return;
    if (now() >= invisibleUntil) {
        invisibleUntil = 0;
        if (!hidden) return;
        if (actors.info(hidden.actor)?.visible === true) hidden = undefined;
        else actors.setVisible(hidden.actor, true);
        return;
    }
    const link = actors.list({ type: "Player", limit: 1 })[0];
    if (link?.visible && actors.setVisible(link.actor, false)) hidden = link;
}

export function applyLinkSpecial(choice: string | undefined, enabled: boolean | undefined): Effect {
    if (typeof enabled !== "boolean") return { status: "invalid_input" };
    if (choice === "reverse") return reverse(enabled);
    if (choice === "invisible") return setInvisible(enabled);
    if (choice === "hyper enemies") {
        hyperUntil = enabled ? extend(hyperUntil) : 0;
        updateHyperEnemies();
        return { status: "applied" };
    }
    return { status: "unsupported" };
}
