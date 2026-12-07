// Profile and manifest parsing, no dependencies.

/**
 * Minimal YAML reader for the profile: nested maps by two-space indentation, scalars
 * (numbers, booleans, strings), comments with #. Lists and anchors are not supported.
 */
export function parseProfileYaml(text) {
  const root = {};
  const stack = [{ indent: -1, obj: root }];
  text.split(/\r?\n/).forEach((raw, lineNo) => {
    const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
    if (!line.trim()) return;
    const indent = line.length - line.trimStart().length;
    const m = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line.trim());
    if (!m) throw new Error(`profile line ${lineNo + 1}: expected "key: value"`);
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].obj;
    const [, key, value] = m;
    if (value === '') {
      parent[key] = {};
      stack.push({ indent, obj: parent[key] });
    } else {
      parent[key] = scalar(value);
    }
  });
  return root;
}

function scalar(v) {
  const s = v.trim().replace(/^["'](.*)["']$/, '$1');
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^[-+]?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

/** manifest.csv with columns file,category,loop (header required). */
export function parseManifestCsv(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return [];
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  if (col('file') < 0 || col('category') < 0) throw new Error('manifest.csv needs a header with at least: file,category,loop');
  return lines.slice(1).map((l, i) => {
    const cells = l.split(',').map((c) => c.trim());
    const loopCell = col('loop') >= 0 ? (cells[col('loop')] || '').toLowerCase() : '';
    const file = cells[col('file')];
    if (!file) throw new Error(`manifest.csv line ${i + 2}: empty file name`);
    return { file, category: (cells[col('category')] || '').toLowerCase(), loop: ['yes', 'true', '1', 'y'].includes(loopCell) };
  });
}

export const stem = (name) => name.replace(/\.[^.]+$/, '');
export const normaliseName = (name) => stem(name).toLowerCase().replace(/[\s-]+/g, '_');
