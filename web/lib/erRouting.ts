import { TEE_ENDPOINT, TEE_VALIDATOR } from "./tee.ts";

/**
 * Magic Router `getDelegationStatus` interpretation, shared by the client and
 * the scripts. Kept free of Next/server imports so it can be unit-tested in
 * plain Node (`lib/__tests__/erRouting.test.ts`).
 */
export type DelegationStatus = {
  isDelegated: boolean;
  fqdn?: string;
  delegationRecord?: { authority: string; owner: string; delegationSlot: number };
};

export type RouterResponse = {
  result?: DelegationStatus;
  error?: { message?: string };
};

/** The router returns fqdn without scheme in some paths; normalise it. */
export function normaliseFqdn(fqdn: string): string {
  const withScheme = fqdn.startsWith("http") ? fqdn : `https://${fqdn}`;
  return withScheme.replace(/\/+$/, "");
}

/**
 * A private run is delegated to the TEE validator, which the router does not
 * resolve into an fqdn: it answers
 * `{"code":-32604,"message":"account has been delegated to unknown ER node: MTEW…"}`.
 * That is still a valid delegation: the endpoint is the documented TEE rollup.
 * Any other error is a real router failure and is thrown.
 */
export function parseDelegationResponse(body: RouterResponse): DelegationStatus {
  if (body.error) {
    const message = body.error.message ?? "";
    if (message.includes("unknown ER node") && message.includes(TEE_VALIDATOR.toBase58())) {
      return { isDelegated: true, fqdn: TEE_ENDPOINT };
    }
    throw new Error(message || "router_error");
  }
  return body.result ?? { isDelegated: false };
}
