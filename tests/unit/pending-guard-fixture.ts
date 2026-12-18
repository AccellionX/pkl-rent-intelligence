/**
 * Shared pending-action lock fixture for unit tests (mirrors usePendingAction).
 */
export function createPendingGuard() {
  let pending = false;
  let lock = false;

  return {
    get pending() {
      return pending;
    },
    async run<T>(action: () => Promise<T>): Promise<T | undefined> {
      if (lock) return undefined;
      lock = true;
      pending = true;
      try {
        return await action();
      } finally {
        lock = false;
        pending = false;
      }
    },
  };
}
