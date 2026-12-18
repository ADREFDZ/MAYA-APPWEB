/** Cobros de clientes (ADR-131): quién ve y quién registra. La base vuelve a revisarlo. */
export const canReadReceipts = (p: Set<string>) => p.has("finance.read") || p.has("finance.receivables.manage");
export const canManageReceipts = (p: Set<string>) => p.has("finance.receivables.manage");
