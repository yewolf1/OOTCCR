export function shouldBlockOcarina(mode: string, expiresAt: number | undefined, now: number): boolean {
    return mode === "play" && expiresAt !== undefined && now < expiresAt;
}
