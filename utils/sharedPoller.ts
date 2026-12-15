// Reference-counted polling: mounted screens share both the timer and in-flight work.
export function createSharedPoller(
  run: (key: string) => Promise<void>,
  intervalMs: number,
  // Browser timer functions require the global receiver, not the timers object.
  timers = { setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis) },
) {
  type Entry = { users: number; task?: Promise<void>; timer?: ReturnType<typeof setInterval>; dirty: boolean };
  const entries = new Map<string, Entry>();
  let active = true;

  function entryFor(key: string) {
    let entry = entries.get(key);
    if (!entry) { entry = { users: 0, dirty: false }; entries.set(key, entry); }
    return entry;
  }

  function refresh(key: string): Promise<void> {
    const entry = entryFor(key);
    if (entry.task) return entry.task;
    entry.dirty = false;
    entry.task = Promise.resolve().then(() => run(key)).finally(() => {
      entry.task = undefined;
      if (entry.dirty && active && entry.users > 0) void refresh(key).catch(() => undefined);
      else if (!entry.users) entries.delete(key);
    });
    return entry.task;
  }

  function start(key: string, entry: Entry) {
    if (!active || entry.timer !== undefined) return;
    void refresh(key).catch(() => undefined);
    entry.timer = timers.setInterval(() => { void refresh(key).catch(() => undefined); }, intervalMs);
  }

  return {
    refresh,
    retain(key: string) {
      const entry = entryFor(key);
      entry.users += 1;
      if (entry.users === 1) start(key, entry);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.users -= 1;
        if (!entry.users) {
          if (entry.timer !== undefined) timers.clearInterval(entry.timer);
          entry.timer = undefined;
          if (!entry.task) entries.delete(key);
        }
      };
    },
    invalidate(key: string) {
      const entry = entries.get(key);
      if (!entry?.users) return;
      if (entry.task || !active) entry.dirty = true;
      else void refresh(key).catch(() => undefined);
    },
    setActive(next: boolean) {
      if (active === next) return;
      active = next;
      for (const [key, entry] of entries) {
        if (!active && entry.timer !== undefined) {
          timers.clearInterval(entry.timer);
          entry.timer = undefined;
        } else if (active && entry.users) start(key, entry);
      }
    },
  };
}
