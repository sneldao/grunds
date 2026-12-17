// Closing story beats — the caller passes the shift flags captured before
// closeDay clears them, never the live vars.

// Ruth's own account of the day. She is the cosiest thing in the build and
// she used to get one line of state text.
export function ruthCloseLine({ robotShift, ruthWasHome, hiredApprentice, crisis, stance }) {
  if (robotShift) return null;
  if (ruthWasHome) return 'Ruth took the day off. The bar was yours.';
  if (hiredApprentice) return 'The apprentice took the bar. Ruth got a breather.';
  if (crisis) return 'Ruth worked a shift she shouldn’t have. Give her a morning.';
  if (stance === 'craft') return 'Ruth — “I kept the pour steady all afternoon.” She says it like a warning.';
  return 'Ruth was on the bar today.';
}

// The evening-call subtitle for the levered waves (the deal and the batch).
// `day` walks the phrasings so consecutive evenings never read alike; the
// day%3==2 slots answer to whether anyone actually walked.
export function waveCall({ day, lever, ratio, waveBalked, waveStockoutAt }) {
  const held = ratio <= 0.06, close = ratio <= 0.15;
  const pick = a => a[day % 3];
  if (lever === 'deal')
    return held
      ? pick(['You held the line.', 'The deal bought the queue its patience.', waveBalked ? 'Cheap cups, and most stayed.' : 'Cheap cups, and nobody walked.'])
      : close
        ? pick(['The call paid off.', 'The deal did most of the work.', 'A few drifted — the price held the rest.'])
        : pick(['Tough wave — the deal bought patience, not speed.', 'The price wasn\'t the problem; the bar was.', 'The deal was the wrong lever today.']);
  return held
    ? pick(['You held the line.', 'The batch took the wave and didn\'t blink.', waveBalked ? 'Most stayed in the queue.' : 'Nobody left the queue.'])
    : close
      ? pick(['The call paid off.', 'The batch earned its keep.', 'Nearly — the batch carried most of them.'])
      : pick(['Tough wave — top up earlier tomorrow.', waveStockoutAt ? 'The batch ran out and the line noticed.' : 'The queue outpaced the bar.', 'The bar couldn\'t keep up with the batch.']);
}

// The week, as the street would remember it: only things that actually
// happened — real returns, a kept promise, real contracts. No invented visits.
const nameList = names => names.length <= 1 ? (names[0] || '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export function crossingMemory(roster, throughDay) {
  const lost = [], returned = [], crossed = [];
  for (const r of roster || []) {
    const events = (r.events || []).filter(e => e.day == null || e.day <= throughDay);
    const lastDefect = events.reduce((at, e, i) => e.outcome === 'defected' ? i : at, -1);
    if (r.absence === 'lost') { lost.push(r.name); continue; }
    if (lastDefect < 0) continue;
    const cameBack = events.slice(lastDefect + 1).some(e => e.outcome === 'served');
    if (cameBack) returned.push(r.name);
    else crossed.push(r.name);
  }
  return { lost, returned, crossed };
}

export function referredGuestMemory(heads) {
  const h = (heads || []).find(x => x.referredByRuth);
  if (!h) return null;
  const days = new Set((h.events || []).filter(e => e.outcome === 'served').map(e => e.day));
  return days.size ? { name: h.name, visits: days.size } : null;
}

export function weekMemory({ standName, mugs, top, restDay, day, robot, contracts, quiet = 0, lost = [], returned = [], crossed = [], ruthGuest = null }) {
  const faces = top ? `${top.name} came in ${top.streak} days running.` : '';
  const shelf = mugs ? `${mugs} ${mugs === 1 ? 'mug' : 'mugs'} on the shelf at ${standName}.` : '';
  const shift = robot ? 'The robot took the bar this week.' : restDay > 0 && restDay <= day ? `You kept your promise. Ruth took day ${restDay} off.` : '';
  const cover = contracts >= 2 ? `Idris wrote you ${contracts} contracts.` : '';
  const hush = quiet > 0 ? (robot ? 'The room is quieter for it.' : 'The room is still quiet from the machine.') : '';
  const gone = lost.length ? `${nameList(lost)} ${lost.length === 1 ? 'goes' : 'go'} to Glasshouse now.` : '';
  const back = returned.length ? `${nameList(returned)} crossed to Glasshouse, then came back.` : '';
  const over = crossed.length ? `${nameList(crossed)} crossed to Glasshouse.` : '';
  const guest = ruthGuest ? `${ruthGuest.name} came because Ruth sent them.` : '';
  return [shelf, faces, shift, cover, hush, gone, back, over, guest].filter(Boolean).join(' ');
}

// The wave's forward line: what the leftovers and the dry spell actually
// suggest for tomorrow, not a replay of the tutorial.
export function batchAdvice(left, dryAt) {
  if (left > 8) return `${left} cups left — try waiting for a queue before buying a batch`;
  if (dryAt) return `the batch ran dry at ${dryAt} — watch for a top-up at 8 cups before 16:00`;
  return 'watch the line before topping up at 8 cups';
}
