'use strict';

// Una celda por valor escalar, sin interpretar nombres o valores como fórmulas.
function csv(value) {
  const rows = [['seccion', 'campo', 'valor']];
  function walk(node, path) {
    if (Array.isArray(node)) { if (!node.length) rows.push([path[0], path.slice(1).join('.'), '[]']); else node.forEach((v, i) => walk(v, [...path, String(i)])); }
    else if (node && typeof node === 'object') Object.keys(node).forEach((k) => walk(node[k], [...path, k]));
    else rows.push([path[0], path.slice(1).join('.'), node === null ? '' : String(node)]);
  }
  Object.keys(value).forEach((key) => walk(value[key], [key]));
  const cell = (v) => { let s = String(v); if (/^[\s\u0000-\u001f]*[=+\-@]/u.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  return '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
module.exports = { csv };
