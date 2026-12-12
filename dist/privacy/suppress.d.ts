/**
 * Small-count suppression for answers that used a capability the attribution profile unlocks (events, funnels,
 * goals or journeys restricted by how visitors arrived). Every count of event occurrences, sessions or visitors
 * from 1 to minCount - 1 becomes null, and what is derived from it (a change, a share of step 1, a rate) too.
 * Zero is kept (it says nothing about anyone). A total that includes withheld counts is kept (an aggregate of
 * aggregates) unless it would give one back: a series' total with one withheld cell, or withheld cells summing to
 * under the floor, is withheld too. Pure.
 */
export interface Suppressed {
    minCount: number;
    /** How many counts were withheld. */
    withheld: number;
    note: string;
}
/** The answer with its small counts withheld, and `suppressed` saying so. */
export declare function suppressSmallCounts<T extends object>(data: T, min: number): T & {
    suppressed: Suppressed;
};
