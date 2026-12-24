export interface SyncRequest {
  readonly project: string;
  readonly dryRun: boolean;
  readonly labels: readonly string[];
}

export function buildSyncRequest(request: SyncRequest): SyncRequest {
  return request;
}
