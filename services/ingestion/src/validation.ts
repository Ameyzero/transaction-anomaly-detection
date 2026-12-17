import { z } from "zod";

/**
 * The shape of a transaction we accept over HTTP. zod both validates AND
 * infers the TypeScript type, so we never have to keep the two in sync by hand.
 */
export const TransactionSchema = z.object({
  amount: z.number().positive().max(100_000_000),
  sourceAccount: z.string().min(3).max(64),
  destinationAccount: z.string().min(3).max(64),
  targetNetwork: z.string().min(2).max(64),
});

export type TransactionInput = z.infer<typeof TransactionSchema>;
