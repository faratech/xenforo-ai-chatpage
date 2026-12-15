import { createContext } from 'react';

/** Scoped to the current transcript. Shared and read-only messages still use isBusy. */
export const TurnInProgress = createContext(false);
