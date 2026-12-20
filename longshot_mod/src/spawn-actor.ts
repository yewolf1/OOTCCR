import actors from "longshot/actors";
import { isTemporaryLimit } from "./action-retry.ts";

export async function spawnActor(options: Parameters<typeof actors.spawn>[0]): Promise<string | null> {
    try {
        return await actors.spawn(options);
    } catch (error) {
        if (isTemporaryLimit(error)) return null;
        throw error;
    }
}
