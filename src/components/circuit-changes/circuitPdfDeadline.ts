/**
 * Work that may never answer (a page of a PDF the reader hangs on, a download whose connection went), ended when its time is
 * up or the person presses 停止. The work itself may go on unheard; nobody waits for it any longer (2026-12-17: a page that
 * did not answer kept the whole comparison waiting, and 停止 did nothing).
 */
export function withinCircuitLimit<T>(work: PromiseLike<T>, milliseconds: number, late: () => unknown, signal?: AbortSignal): Promise<T> {
  // Asked for once: a database request is sent each time somebody waits for it. What it still says after it was left is
  // heard by nobody, and is no unhandled failure.
  const running = Promise.resolve(work);
  running.catch(() => undefined);
  return new Promise<T>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException("stopped", "AbortError")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); reject(late()); }, milliseconds);
    if (signal?.aborted) { stop(); return; }
    signal?.addEventListener("abort", stop, { once: true });
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", stop); };
    running.then(value => { done(); resolve(value); }, error => { done(); reject(error); });
  });
}
