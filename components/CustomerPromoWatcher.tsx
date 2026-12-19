/**
 * Push local quando a loja lança cupom/promoção (independente do pedido).
 */
import { useCallback, useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  listCouponNotices,
  type CouponNotice,
} from '@/utils/couponNotices';
import { alertCustomerNewPromo } from '@/services/rolePushAlerts';

export function CustomerPromoWatcher() {
  const { user } = useAuth();
  const primed = useRef(false);
  const known = useRef<Set<string>>(new Set());

  const poll = useCallback(async () => {
    if (!user?.id) return;
    let notices: CouponNotice[] = [];
    try {
      notices = await listCouponNotices(user.id);
    } catch {
      return;
    }

    if (!primed.current) {
      notices.forEach((n) => known.current.add(n.id));
      primed.current = true;
      return;
    }

    for (const n of notices) {
      if (known.current.has(n.id)) continue;
      known.current.add(n.id);
      void alertCustomerNewPromo({
        promoId: n.id,
        businessName: n.businessName,
        title: n.title,
        summary: n.summary,
      });
    }
  }, [user?.id]);

  useEffect(() => {
    primed.current = false;
    known.current = new Set();
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    void poll();
    const tick = setInterval(() => void poll(), 20_000);
    return () => clearInterval(tick);
  }, [user?.id, poll]);

  return null;
}
