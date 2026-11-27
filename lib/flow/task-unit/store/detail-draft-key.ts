const prefix = 'flowme:v4:detail-pending:';
export const detailDraftPrefix = (owner: string) => prefix + encodeURIComponent(owner) + ':';
export const pendingDetailOpsKey = (deviceId: string, owner?: string) => (owner ? detailDraftPrefix(owner) : prefix) + deviceId;
