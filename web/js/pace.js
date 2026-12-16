export const QUIET_MUL = 4;

export function isQuiet(s) {
  const { phase, paused, closed, modalOpen, cardVisible, momentPending, dayMin, offerResolved, incidentPending, settled } = s;
  if (phase !== 'trading' || paused || closed || modalOpen || cardVisible || momentPending) return false;
  if (!settled) return false;
  if (dayMin < 660) return true;
  if (offerResolved && dayMin < 810) return true;
  if (dayMin >= 960 && dayMin < 1020 && !incidentPending) return true;
  return false;
}

// A decision on screen owns the clock.
//
// Cards and modals used to run over a live sim: a moment card lives 45 sim
// minutes, which is 45 real seconds at 1× but 9 at 5× and 2 at 20×. A player
// who stopped to read the trade-off lost the call — and losing a decision to
// reading speed teaches nothing. While a decision surface is up the day does
// not advance at all; queued cards still pump, so nothing gets stuck.
export function holdsClock(s) {
  const { phase, paused, closed, modalOpen, cardVisible } = s;
  if (phase !== 'trading' || paused || closed) return false;
  return !!modalOpen || !!cardVisible;
}
