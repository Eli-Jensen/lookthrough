// The one door to the outside world. Every upstream call (Plaid, price providers) goes
// through `outbound`, so tests can swap in a mock with `setFetch` and never hit the network.
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const real: FetchFn = (input, init) => fetch(input, init);
let impl: FetchFn = real;

export const outbound: FetchFn = (input, init) => impl(input, init);

/** Tests only: replace the upstream fetch. Call with no argument to restore the real one. */
export function setFetch(f?: FetchFn) {
  impl = f ?? real;
}
