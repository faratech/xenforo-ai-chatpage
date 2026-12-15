import { createContext } from 'react';

export const SOURCE_PANEL_ID = 'wf-source-panel';
/** Only one answer's sources are open at a time; the newest request wins. */
export const SOURCE_PANEL_EVENT = 'wf-source-panel-open';

export interface SourcePanelHost {
  /** Reviewed details of the selected support case, shown beside its sources. */
  pcProfile?: readonly (readonly [label: string, value: string])[];
}

/** Null outside the live chat (shared snapshots), where sources stay inline. */
export const SourcePanelContext = createContext<SourcePanelHost | null>(null);
