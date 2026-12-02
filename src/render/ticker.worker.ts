/**
 * Browsers stop animation frames and slow main-thread timers in a hidden tab, but not timers in a worker.
 * The versus host uses this tick to keep the match running for the guests while its own tab is hidden.
 */
const scope = self as unknown as { onmessage: ((e: MessageEvent<number>) => void) | null; postMessage(message: number): void };
let timer: ReturnType<typeof setInterval> | undefined;

scope.onmessage = (e) => {
  clearInterval(timer);
  timer = e.data > 0 ? setInterval(() => scope.postMessage(0), e.data) : undefined;
};
