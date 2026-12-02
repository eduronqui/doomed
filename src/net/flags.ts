import { FLAGS_PATH, parseFlags, type Flags } from './signal';

export const FLAGS_TIMEOUT_MS = 3000;
const OFF: Flags = { versus: false };

export async function loadFlags(fetchFn: typeof fetch, timeoutMs = FLAGS_TIMEOUT_MS): Promise<Flags> {
  try {
    const response = await fetchFn(FLAGS_PATH, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    return response.ok ? parseFlags(await response.json()) : OFF;
  } catch {
    return OFF;
  }
}
