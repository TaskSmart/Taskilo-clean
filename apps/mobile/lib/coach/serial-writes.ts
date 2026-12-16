/**
 * One queue for a value kept on the device: reads and writes run in order, writes asked for while
 * one runs are merged so only the newest is written next, and `after` (such as refreshing a screen
 * that reads through this same queue) runs once those writes are done, never inside them.
 */
export function coachSerialWrites<Input>(
  write: (input: Input) => Promise<void>,
  after: (input: Input) => Promise<unknown>,
) {
  let queue: Promise<unknown> = Promise.resolve();
  let latest: Input | undefined;
  let writing: Promise<void> | undefined;

  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next;
    return next;
  }

  function keep(input: Input): Promise<void> {
    latest = input;
    writing ??= serialize(async () => {
      while (latest !== undefined) {
        const next = latest;
        latest = undefined;
        await write(next);
      }
    }).finally(() => {
      writing = undefined;
    });
    return writing.then(() => after(input)).then(() => undefined);
  }

  return { serialize, keep };
}
