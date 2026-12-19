/** After the email code (or Google / QR sign-in) the person is asked once per sign-in to confirm or change the name others see. */
const KEY = 'myy.nameStep';
export const wantNameStep = (): boolean => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
export const setNameStep = (): void => { try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode: skip the step */ } };
export const clearNameStep = (): void => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } };
