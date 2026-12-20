type RemovalStatus = "applied" | "unavailable" | "unconfirmed";

export async function removeFinalCapacity(
    contents: readonly string[],
    readStock: (item: string) => number | null,
    removeCapacity: () => Promise<RemovalStatus>,
    clearStock: (item: string, stock: number) => Promise<boolean>,
): Promise<RemovalStatus> {
    if (contents.some(item => readStock(item) == null)) return "unavailable";
    const status = await removeCapacity();
    if (status !== "applied") return status;
    for (const item of contents) {
        const stock = readStock(item);
        if (stock == null || !await clearStock(item, stock)) return "unconfirmed";
    }
    return "applied";
}
