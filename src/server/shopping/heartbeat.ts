/** When the reminder timer last looked, shared across the server's bundles so Settings can show it is running. */
const holder = globalThis as unknown as { __homeOsTimer?: { started: boolean; checkedAt: number | null } };
export const timerState = (holder.__homeOsTimer ??= { started: false, checkedAt: null });
export const timerCheckedAt = () => timerState.checkedAt;
