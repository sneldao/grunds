// Campaign-scoped memory identity. Pure and deterministic: the same stand,
// seed and campaign run always produce the same opaque scope; a reset run or
// another player/seed cannot share long-term memories by accident.
export function memoryScopeFor({ seed = 7, owner = 'local', runId = 'legacy' } = {}) {
  const n = Number(seed);
  const s = Number.isFinite(n) ? Math.trunc(n) : 7;
  const clean = (value, fallback) => {
    const t = String(value ?? '').trim().slice(0, 80);
    return t || fallback;
  };
  return `campaign:${JSON.stringify([s, clean(runId, 'legacy'), clean(owner, 'local')])}`;
}
