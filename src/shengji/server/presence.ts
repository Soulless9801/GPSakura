/** What a page announces about its player; `team` is -1 until they join one. */
export interface PresenceData {
    username?: string;
    team?: number;
}

export interface PresenceEntry {
    clientId: string;
    timestamp: number;
    data?: PresenceData;
}

const hasTeam = ({ data }: PresenceEntry): boolean => data?.team === 0 || data?.team === 1;

/** One entry per player, however many tabs they have open: their newest one with a team, or else their newest. */
export function onePerPlayer(entries: PresenceEntry[]): PresenceEntry[] {
    const players = new Map<string, PresenceEntry>();
    for (const entry of entries) {
        const other = players.get(entry.clientId);
        const isBetter = !other || (hasTeam(entry) === hasTeam(other) ? entry.timestamp >= other.timestamp : hasTeam(entry));
        if (isBetter) {players.set(entry.clientId, entry);}
    }
    return [...players.values()];
}
