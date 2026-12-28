import { lstatSync, readFileSync } from 'node:fs';
import { atomic, check, fingerprint } from './proposals.mjs';
import { dependencies } from './scope.mjs';

const declaration =
  /\b(?:function|class|interface|type|const|let|var|def|fn|struct|enum|func)\s+([A-Za-z_$][\w$]{1,63})\b/g;
export function outline(file, text) {
  const names = new Set();
  for (const match of text.matchAll(file.endsWith('.css') ? /\.[a-zA-Z][\w-]{2,60}/g : declaration)) {
    if (/^(?:const|var|let)\b/.test(match[0]) && !/^[A-Z]/.test(match[1])) continue;
    names.add(match[1] || match[0]);
    if (names.size >= 32) break;
  }
  return [file, ...names];
}
// Persist only identifier metadata. Always re-read and fingerprint after a restart.
export function loadOutlines(path) {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || st.size > 4 * 1024 * 1024) return new Map();
    const rows = JSON.parse(readFileSync(path, 'utf8'));
    return new Map(
      rows.filter(
        (r) =>
          Array.isArray(r) &&
          r.length === 2 &&
          Array.isArray(r[1]) &&
          r[1].length <= 32 &&
          r[1].every((s) => typeof s === 'string' && /^\.?[\w$-]{1,64}$/.test(s)),
      ),
    );
  } catch {
    return new Map();
  }
}
export function saveOutlines(path, index) {
  const data = JSON.stringify(
    index.outline.map(([file, ...names]) => [fingerprint(file + '\0' + index.sources.get(file)), names]),
  );
  if (Buffer.byteLength(data) <= 4194304) atomic(path, data);
}
export function symbol(index, name) {
  check(/^[a-zA-Z_$][\w$]{1,63}$/.test(name), 'Enter a single symbol name.');
  const rows = [],
    defs = new Set(),
    { reverse } = dependencies(index);
  const pattern = new RegExp('(?<![\\w$])' + name.replaceAll('$', '\\$') + '(?![\\w$])');
  for (const [file, text] of index.sources) {
    if (!text.includes(name)) continue;
    let line = 0;
    for (const part of text.split('\n')) {
      line++;
      if (!pattern.test(part)) continue;
      const kind = [...part.matchAll(declaration)].some((x) => x[1] === name)
        ? 'definition'
        : /^\s*(?:import|from)\b|require\(/.test(part)
          ? 'import'
          : part
                .slice(part.indexOf(name) + name.length)
                .trimStart()
                .startsWith('(')
            ? 'call'
            : 'reference';
      if (kind === 'definition') defs.add(file);
      if (rows.length < 500) rows.push({ file, line, kind });
    }
  }
  return {
    name,
    rows,
    importers: [...new Set([...defs].flatMap((f) => [...(reverse.get(f) || [])]))].slice(0, 100),
  };
}
export function focused(project, t, sources) {
  if (!project.autoFocus || Object.keys(t.focus || {}).length) return t.focus;
  const terms = new Set((t.title + ' ' + t.brief).match(/[A-Za-z_$][\w$]{3,}/g) || []),
    focus = {};
  for (const [file, text] of sources) {
    if (text.length < 8000 || text.split('\n', 121).length <= 120) continue;
    const anchors = [...text.matchAll(declaration)]
      .filter((m) => terms.has(m[1]) && text.indexOf(m[0]) === text.lastIndexOf(m[0]))
      .map((m) => m[0]);
    if (anchors.length && anchors.length <= 3) focus[file] = anchors;
  }
  return focus;
}
