import type { SyncCost as Cost } from '../../../src/types';

export function SyncCost({ cost }: { cost?: Cost | null }) {
  if (!cost) return null;
  const amount = cost.usd === null ? 'unavailable' : cost.usd > 0 && cost.usd < 0.000001 ? '<$0.000001'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: cost.usd < 0.01 ? 6 : 2 }).format(cost.usd);
  const explanation = 'Estimated cost of preparing this sync, including retries. Excludes chat and calls. Based on API prices, not your bill.';
  const qualification = cost.usd === null ? ' Usage or pricing was not recorded.' : !cost.complete ? ' Partial: some usage or pricing is missing, or work is still running.' : '';
  return <span className="sync-cost small muted" title={explanation + qualification}>Est. cost: {amount}{cost.usd !== null && !cost.complete ? ' (partial)' : ''}</span>;
}
