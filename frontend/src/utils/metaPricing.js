export function positiveInteger(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * Calculate Meta's progressive monthly volume-tier cost.
 * Rows are [from, to|null, rate]; only messages inside each tier use that tier's rate.
 */
export function calculateTieredCost(quantity, tiers = []) {
  let remaining = positiveInteger(quantity);
  const totalQuantity = remaining;
  const chunks = [];
  let cost = 0;

  for (const [rawFrom, rawTo, rate] of tiers) {
    if (remaining <= 0) break;

    // Meta documents the first list tier as 0 → N, but the first message is
    // message #1. Treat the lower bound as max(1, from) so a 0→100,000 tier
    // contains exactly 100,000 messages.
    const from = Math.max(1, Number(rawFrom) || 1);
    const to = rawTo === null || rawTo === undefined ? Infinity : Number(rawTo);
    const capacity = to === Infinity ? remaining : Math.max(0, to - from + 1);
    const count = Math.min(remaining, capacity);

    if (count > 0) {
      const chunkCost = count * rate;
      chunks.push({
        from,
        to: to === Infinity ? null : to,
        rate,
        count,
        cost: chunkCost,
      });
      cost += chunkCost;
      remaining -= count;
    }
  }

  // Every official tier table ends with an open tier, but keep a conservative
  // list-rate fallback so malformed future data can never under-price traffic.
  if (remaining > 0 && tiers.length) {
    const rate = tiers[tiers.length - 1][2];
    cost += remaining * rate;
    chunks.push({ from: null, to: null, rate, count: remaining, cost: remaining * rate });
    remaining = 0;
  }

  const listRate = tiers[0]?.[2] ?? 0;
  const listCost = totalQuantity * listRate;

  return {
    quantity: totalQuantity,
    cost,
    listCost,
    savings: Math.max(0, listCost - cost),
    effectiveRate: totalQuantity ? cost / totalQuantity : 0,
    chunks,
  };
}
