import { version } from "longshot";
import { exists, text } from "longshot/files";
import { info } from "longshot/log";
import { every } from "longshot/time";

export const isStable = version.longshot === "v4.1.0";
type Reply = { id: string; applied: boolean };
type Host = { session: string; seenAt: number; ready: boolean; slots: Record<string, string>;
    response?: Reply; equipmentResponse?: Reply; swordReady?: boolean; swordResponse?: Reply;
    contentDeferred?: boolean };
export let stableHost: Host | undefined;
let session: string;
let writeId = 0;

export function configureStableHost(id: string): void {
    session = id;
    if (!isStable) return;
    const file = "heart-host.json";
    let reading = false;
    every(0.2, () => {
        if (reading || !exists(file)) return;
        reading = true;
        text(file).then(raw => {
            const next: Host = JSON.parse(raw);
            if (next.session === session) stableHost = next;
        }).catch(() => undefined).finally(() => { reading = false; });
    });
}

export const stableHostReady = () => !!stableHost?.ready && Date.now() - stableHost.seenAt < 6500;

export function requestStableWrite(kind: "HEART" | "EQUIPMENT" | "SWORD", values: {
    before: number | string | string[]; target: number | string | string[]; age?: "child" | "adult";
}): { id: string; expiresAt: number } {
    const id = `${session}-${++writeId}`;
    const expiresAt = Date.now() + 4500;
    info(`OOTCCR_${kind}_WRITE ` + JSON.stringify({ id, session, ...values, expiresAt }));
    return { id, expiresAt };
}
