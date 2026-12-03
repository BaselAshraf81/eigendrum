/**
 * The console's detail slider: more modes on a finer mesh, for a slower solve.
 * Standard is the home page's 16 modes at 2200 nodes. Measured on the disk, a mesh
 * of 2200 nodes keeps about 15 modes within 1% of the exact answer, 4000 nodes about
 * 24 and 6000 nodes about 32, so each step only asks for modes its mesh can resolve.
 * The extra modes add a faint, short brightness to the attack, most on low notes.
 */
export const DETAIL_STEPS = [
  { modes: 16, nodes: 2200, text: 'standard, 16 modes' },
  { modes: 24, nodes: 4000, text: 'fine, 24 modes, solves in about 2 s' },
  { modes: 32, nodes: 6000, text: 'finest, 32 modes, solves in about 6 s' },
];

/** Wires the range input and its output to setDetail({ modes, nodes }). */
export function mountDetail(input, output, setDetail) {
  if (!input) return;
  const show = () => {
    const step = DETAIL_STEPS[Number(input.value)] || DETAIL_STEPS[0];
    if (output) output.textContent = step.text;
    input.setAttribute('aria-valuetext', step.text);
    return step;
  };
  input.addEventListener('input', () => setDetail(show()));
  // A reload can restore the slider's last position, so follow it rather than show a step that is not in use.
  const restored = show();
  if (restored !== DETAIL_STEPS[0]) setDetail(restored);
}

/** The overtones slider's readout: 0.5 is the home page's balance. */
function overtonesText(balance) {
  if (Math.abs(balance - 0.5) < 1e-9) return 'standard, 0.50';
  return `${balance < 0.5 ? 'duller, high modes die faster' : 'brighter, high modes ring longer'}, ${balance.toFixed(2)}`;
}

/**
 * Wires the overtones range input (0 to 100) and its output to setOvertones(balance),
 * the balance between decayTimes' mass and stiffness damping terms, 0 to 1.
 */
export function mountOvertones(input, output, setOvertones) {
  if (!input) return;
  const show = () => {
    const balance = Number(input.value) / 100;
    const text = overtonesText(balance);
    if (output) output.textContent = text;
    input.setAttribute('aria-valuetext', text);
    return balance;
  };
  input.addEventListener('input', () => setOvertones(show()));
  // A reload can restore the slider's last position, so follow it.
  setOvertones(show());
}