import { randomUUID } from "node:crypto";
import { MODEL_CREDIT_AMOUNTS } from "@rakazo/contracts";
import type { AdminCommand } from "./admin-command.js";
import { AdminCommandError } from "./admin-command.js";

export const paypalSandboxCommand: AdminCommand = {
  path: ["billing", "paypal-sandbox"],
  usage: "[--checkout]",
  flags: ["checkout"],
  parse: (args, flags) => {
    if (args.length) return null;
    return async ({ env, signal }) => {
      const { PayPalApiError, paypalSandbox, paypalSandboxCredentials } = await import(
        "@rakazo/adapters/paypal-sandbox"
      );
      const credentials = paypalSandboxCredentials(process.env);
      if (!credentials)
        throw new AdminCommandError(
          "Set PAYPAL_SANDBOX_CLIENT_ID and PAYPAL_SANDBOX_CLIENT_SECRET.",
        );
      const sandbox = paypalSandbox(credentials);
      try {
        if (!flags.checkout) {
          await sandbox.check(signal);
          return {
            text: "PayPal accepted the sandbox app credentials.",
            json: { authenticated: true, mode: "sandbox" },
          };
        }
        const order = await sandbox.createTestOrder(
          {
            amountCents: MODEL_CREDIT_AMOUNTS[0],
            reference: randomUUID(),
            returnUrl: env.webOrigin,
            cancelUrl: env.webOrigin,
          },
          signal,
        );
        return {
          text: `PayPal created an approval link for a sandbox order.\n${order.url}`,
          json: { mode: "sandbox", approvalUrl: order.url },
        };
      } catch (error) {
        if (error instanceof PayPalApiError) throw new AdminCommandError(error.message);
        throw new AdminCommandError("Could not complete the PayPal sandbox check.");
      }
    };
  },
};
