/** Only recover from memory pressure at a known buffer allocation site. */
export const isBufferAllocationFailure = (error: unknown): boolean =>
  error instanceof Error && /^(?:Array buffer allocation failed|(?:uncaught exception: )?out of memory)$/iu.test(error.message);
