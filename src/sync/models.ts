import type { SyncModels } from '../types';
import { config } from '../config';

export function defaultModels(): SyncModels {
  const limit = config.piMaxInvocations;
  return {
    summary: config.piSummaryModel,
    final: config.piFinalModel,
    max_invocations: Number.isInteger(limit) ? Math.max(1, Math.min(limit, 500)) : 120,
  };
}
