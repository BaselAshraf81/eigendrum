/**
 * The "save modes" buttons on /erae: the last strike's modes as JSON, and the
 * drum's mode ratios as a Scala .scl tuning. The format lives in modeexport.js;
 * this file only reads a snapshot from main and hands a file to its download().
 */
import { buildModeExport, exportBaseName, toJson, toScala } from '../modeexport.js';

/**
 * json, scl: the two buttons. status: the polite live text next to them.
 * modes.snapshot() returns main's snapshot or null while solving, and
 * modes.download(blob, name) saves a file.
 */
export function mountSave({ json, scl, status }, modes) {
  if (!json || !scl || !modes) return;
  const say = (text) => {
    if (status) status.textContent = text;
  };
  const save = (kind) => {
    say('');
    const snap = modes.snapshot();
    if (!snap) {
      say('wait for the drum to finish solving');
      return;
    }
    if (kind === 'json' && !snap.strike) {
      say('strike the drum first, then save its modes');
      return;
    }
    const now = new Date().toISOString();
    const base = exportBaseName(snap.shape);
    let text;
    let name;
    let type;
    try {
      if (kind === 'json') {
        text = toJson(buildModeExport(snap, { now }));
        name = `eigendrum-${base}-modes.json`;
        type = 'application/json';
      } else {
        text = toScala(snap, { now });
        name = `eigendrum-${base}.scl`;
        type = 'text/plain;charset=us-ascii';
      }
    } catch (err) {
      console.error('mode export failed', err);
      say('could not save the modes');
      return;
    }
    modes.download(new Blob([text], { type }), name);
    say(`saved ${name}`);
  };
  json.addEventListener('click', () => save('json'));
  scl.addEventListener('click', () => save('scl'));
}
