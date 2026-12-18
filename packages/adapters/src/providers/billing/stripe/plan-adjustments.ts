import { z } from "zod";

type ListPages = <T>(path: string, schema: z.ZodType<T>) => Promise<T[]>;

export async function planAdjustments(customer: string, created: number, listPages: ListPages) {
  const charges = await listPages(
    `/v1/charges?customer=${customer}&created[gte]=${created}`,
    z.object({
      payment_intent: z.string().nullable(),
      disputed: z.boolean(),
      refunded: z.boolean(),
      amount_refunded: z.number().int().nonnegative().optional(),
      amount: z.number().int().nonnegative().optional(),
    }),
  );
  const reversed = new Set<string>();
  const uncertain = new Set<string>();
  const disputed = new Map<string, number | undefined>();
  let unallocated = false;
  for (const charge of charges) {
    const intent = charge.payment_intent;
    if (!intent) {
      if (charge.refunded || charge.disputed || charge.amount_refunded) unallocated = true;
      continue;
    }
    if (charge.refunded) reversed.add(intent);
    else if (charge.amount_refunded) uncertain.add(intent);
    if (charge.disputed) disputed.set(intent, charge.amount);
  }
  for (const [intent, amount] of disputed) {
    const disputes = await listPages(
      `/v1/disputes?payment_intent=${encodeURIComponent(intent)}`,
      z.object({ status: z.string(), amount: z.number().int().nonnegative().optional() }),
    );
    const losses = disputes.filter((item) => item.status === "lost");
    if (!losses.length) continue;
    // Keep the partner program's lost-dispute rule separate from exact revenue reporting.
    reversed.add(intent);
    if (amount === undefined || losses.length !== 1 || losses[0]?.amount !== amount)
      uncertain.add(intent);
  }

  return async (invoiceId: string) => {
    if (!reversed.size && !uncertain.size && !unallocated) return { reversed: false };
    const payments = await listPages(
      `/v1/invoice_payments?invoice=${encodeURIComponent(invoiceId)}&status=paid`,
      z.object({ payment: z.object({ payment_intent: z.string().nullish() }) }),
    );
    const intents = payments.map((item) => item.payment.payment_intent);
    const reversedCount = intents.filter((id) => id && reversed.has(id)).length;
    const fullyReversed = reversedCount > 0 && reversedCount === intents.length;
    const unresolved =
      unallocated ||
      !intents.length ||
      intents.some((id) => !id || uncertain.has(id)) ||
      (reversedCount > 0 && !fullyReversed);
    return { reversed: fullyReversed, ...(unresolved && { reconciliationRequired: true }) };
  };
}
