/** A message could not be delivered. `retryable` says whether trying again can help. */
export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message);
  }
}

/** The channel cannot be used at all (for example email with no provider set up). The delivery is skipped, not failed. */
export class DeliverySkipped extends Error {}
