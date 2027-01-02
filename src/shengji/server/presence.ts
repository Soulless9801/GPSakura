/**
 * What a page announces about its player. All tabs of one player are one person: each tab takes
 * over, and announces as its own, the newest pick it hears of.
 */
export interface PresenceData {
    username: string;
    team: number; // -1 until they join one
    pickedAt: number; // when they picked it: 0 if they never did
}

export type Pick = Omit<PresenceData, "username">;

export interface PresenceEntry {
    clientId: string;
    timestamp: number;
    data?: Partial<PresenceData>;
}

/** Positive if `a` is newer. The team settles equal times, so that all tabs and the server agree. */
export function comparePicks(a: Partial<Pick> = {}, b: Partial<Pick> = {}): number {
    return (a.pickedAt ?? 0) - (b.pickedAt ?? 0) || (a.team ?? -1) - (b.team ?? -1);
}

/** One entry per player, however many tabs they have open: the one with the newest pick, or else the newest. */
export function onePerPlayer(entries: PresenceEntry[]): PresenceEntry[] {
    const players = new Map<string, PresenceEntry>();
    for (const entry of entries) {
        const other = players.get(entry.clientId);
        const isBetter = !other || (comparePicks(entry.data, other.data) || entry.timestamp - other.timestamp) > 0;
        if (isBetter) {players.set(entry.clientId, entry);}
    }
    return [...players.values()];
}
