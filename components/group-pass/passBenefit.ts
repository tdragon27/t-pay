import { displayGroupAmount, type GroupSeat } from '../../utils/groupPass';
import type { SponsorState } from '../../utils/sponsoredPass';

// A campaign cap is a single-use discount, not an addition to the wallet balance.
export function passBenefit(seat: GroupSeat, status?: SponsorState) {
  const campaign = status?.campaign;
  if (
    !seat.mine ||
    !seat.paid ||
    seat.refunded ||
    seat.refundPending ||
    !campaign?.live ||
    campaign.closed ||
    !campaign.funded ||
    Date.now() >= campaign.ends * 1000 ||
    !status?.used ||
    status.used.includes(seat.invoiceId)
  ) {
    return null;
  }
  return { limit: displayGroupAmount(campaign.cap), expires: campaign.ends * 1000 };
}
