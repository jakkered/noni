// What this viewer sees of sales. Two things decide it: the company connected
// Stripe on the web, and the company admin lets campaign managers see dollars
// in Team, Manager access (Financials). A company admin sees them once Stripe
// is connected.
import { useMemo } from 'react';

import { useAuth } from '../../../lib/auth';
import type { SalesView } from '../../../lib/v2-format';
import { useV2Data } from '../../../lib/v2-posts';

export function useSalesView(): SalesView & { any: boolean; /** Creator pay in dollars: Financials access, no Stripe needed. */ spend: boolean } {
  const { managerAccess } = useAuth();
  const stripe = useV2Data((s) => s.salesConnected);
  const preview = useV2Data((s) => s.previewAccess);
  const access = preview ?? managerAccess;
  const sales = stripe && access.viewFinancials;
  const spend = access.viewFinancials;
  const signups = useV2Data((s) => s.accountsConnected) && access.viewSignups;
  return useMemo(() => ({ sales, signups, any: sales, spend }), [sales, signups, spend]);
}
