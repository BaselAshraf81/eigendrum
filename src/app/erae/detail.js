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
