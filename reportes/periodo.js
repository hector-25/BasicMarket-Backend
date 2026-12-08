'use strict';

function periodo(query) {
  if (!query || Object.keys(query).sort().join(',') !== 'desde,hasta') return null;
  const parse = (s) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const t = Date.parse(`${s}T00:00:00.000Z`);
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s || Number(s.slice(0, 4)) < 1000) return null;
    return t;
  };
  const from = parse(query.desde); const to = parse(query.hasta);
  if (from === null || to === null || from > to || to + 2 * 86400000 > 253402300799999) return null;
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const midnightUtc = (day) => {
    let guess = day + 5 * 3600000;
    for (let i = 0; i < 3; i++) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(({ type, value }) => [type, value]));
      const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
      const delta = day - local; if (delta === 0) return new Date(guess).toISOString(); guess += delta;
    }
    return null;
  };
  const inicioUtc = midnightUtc(from); const finUtc = midnightUtc(to + 86400000);
  if (!inicioUtc || !finUtc) return null;
  return { desde: query.desde, hasta: query.hasta, zonaHoraria: 'America/Guayaquil',
    inicioUtc, finUtc };
}
module.exports = { periodo };
