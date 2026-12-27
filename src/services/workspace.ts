/** Account records have their own clocks. Chat histories retain only references. */
export type WorkspaceBody = {
  device: { edition: string; build: string; device: string; style: string };
  project: { instructions: string; notes: string[] };
  copy: { original: string; text: string; format: 'md' | 'conf' | 'ps1' };
};
export type WorkspaceKind = keyof WorkspaceBody;
export type WorkspaceSummary = {
  id: string; title: string; kind: WorkspaceKind; revision: number; updated_at: number; expires_at: number;
};
export type WorkspaceData = {
  [K in WorkspaceKind]: { kind: K; body: WorkspaceBody[K] } & (K extends 'project' ? { chats: string[] } : object)
}[WorkspaceKind];
export type WorkspaceItem = WorkspaceSummary & WorkspaceData;
export type WorkspaceEdit = Partial<WorkspaceSummary> & { title: string } & WorkspaceData;
export type Selection = Partial<Record<'device' | 'project', Pick<WorkspaceSummary, 'id' | 'title' | 'revision'>>>;
export type ProjectChat = { id: string; title: string };
export type EditRequest = Pick<WorkspaceBody['copy'], 'format' | 'text'>;
