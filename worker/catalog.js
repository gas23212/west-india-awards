export const nominations = [
  { id: 'admin', name: 'Админ года', limit: 1, main: true },
  { id: 'vibe', name: 'Вайбкодер года', limit: 1, main: true },
  { id: 'art', name: 'Художник и меможабер года', limit: 2, main: true },
  { id: 'phrase', name: 'Фраза года', limit: 1 },
  { id: 'comeback', name: 'Камбэк года', limit: 1 },
  { id: 'discovery', name: 'Открытие года', limit: 1 },
  { id: 'duo', name: 'Дуэт года', limit: 1 },
  { id: 'project', name: 'Проект года', limit: 1 },
  { id: 'legend', name: 'Легенда чата', limit: 1 },
  { id: 'youtube', name: 'Ютубер года', limit: 1 },
  { id: 'trd', name: 'ТРДшник года', limit: 1 },
  { id: 'nahryuk', name: 'Нахрюкер года', limit: 1 },
  { id: 'chorh', name: 'Чорх года', limit: 1 },
  { id: 'event', name: 'Событие года', limit: 1 },
  { id: 'nickname', name: 'Ник года', limit: 1 },
];

export const main = nominations.filter((item) => item.main);
export const finalistsCount = 6;
export const defaultPool = nominations.filter((item) => !item.main).map((item) => item.id);
export const defaults = defaultPool.slice(0, finalistsCount);
export const demoCandidates = ['Пример кандидата А', 'Пример кандидата Б', 'Пример кандидата В'];

export function activeNominations(selected, custom = []) {
  return [...main, ...[...nominations, ...custom].filter((item) => !item.main && selected.includes(item.id))];
}

export function selectionPool(ids, catalog) {
  return ids.map((id) => catalog.find((item) => !item.main && item.id === id)).filter(Boolean);
}

export function validSelection(choices, allowed, minimum, maximum = minimum) {
  return Array.isArray(choices) && choices.length >= minimum && choices.length <= maximum
    && new Set(choices).size === choices.length && choices.every((id) => allowed.includes(id));
}

export function rankSelection(pool, totals) {
  const results = pool.map(({ id, name }) => ({ id, name, count: totals.get(id) ?? 0 }));
  results.sort((a, b) => b.count - a.count);
  const cutoff = results[finalistsCount - 1].count;
  const hasTie = results[finalistsCount]?.count === cutoff;
  const leaders = (hasTie ? results.filter((item) => item.count > cutoff) : results.slice(0, finalistsCount)).map((item) => item.id);
  const tied = hasTie ? results.filter((item) => item.count === cutoff).map((item) => item.id) : [];
  return { results, leaders, tied, slots: finalistsCount - leaders.length };
}

export function selectionWinners(totals) {
  const draw = totals.tied.map((id) => ({ id, key: crypto.randomUUID() })).sort((a, b) => a.key.localeCompare(b.key));
  return [...totals.leaders, ...draw.slice(0, totals.slots).map((item) => item.id)];
}

export function validateBallot(categories, choices) {
  if (!choices || Array.isArray(choices) || typeof choices !== 'object' || Object.keys(choices).length !== categories.length) return null;
  const entries = categories.map(({ id, candidates, limit }) => {
    const picks = choices[id];
    if (!Array.isArray(picks) || !picks.length || picks.length > limit || new Set(picks).size !== picks.length
      || picks.some((index) => !Number.isInteger(index) || index < 0 || index >= candidates.length)) return null;
    return [id, picks];
  });
  return entries.includes(null) ? null : Object.fromEntries(entries);
}

export function prepareSuggestion(body, categories) {
  const title = normalizeName(body.title);
  if (!title || title.length > 160 || !['candidate', 'nomination'].includes(body.kind)) return null;
  const nomination = body.kind === 'candidate' ? body.nomination : '';
  if (body.kind === 'candidate' && !categories.some((item) => item.id === nomination)) return null;
  return { kind: body.kind, nomination, title, nameKey: title.toLocaleLowerCase('ru') };
}

export function normalizeName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
}

export function candidateLists(categories, supplied) {
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) return { error: 'Добавь списки кандидатов.' };
  const namesByCategory = {};
  for (const { id, name } of categories) {
    const list = supplied[id];
    if (!Array.isArray(list) || list.length > 100) return { error: 'Проверь список кандидатов в номинации «' + name + '».' };
    const clean = list.map(normalizeName);
    if (clean.some((item) => !item || item.length > 160) || new Set(clean.map((item) => item.toLocaleLowerCase('ru'))).size !== clean.length) {
      return { error: 'Проверь имена кандидатов в номинации «' + name + '». Имена должны отличаться.' };
    }
    namesByCategory[id] = clean;
  }
  return { candidates: namesByCategory };
}

async function orderKey(seed, id, at) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed + ':' + id + ':' + at));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function finalPlaces(category, totals, seed) {
  const ranked = category.candidates
    .map((name, at) => ({ name, at, count: totals.get(at) ?? 0 }))
    .filter((item) => item.count > 0);
  const counts = new Map();
  for (const { count } of ranked) counts.set(count, (counts.get(count) ?? 0) + 1);
  const sorted = await Promise.all(ranked.map(async (candidate) => ({
    ...candidate, order: counts.get(candidate.count) > 1 ? await orderKey(seed, category.id, candidate.at) : '',
  })));
  sorted.sort((a, b) => b.count - a.count || a.order.localeCompare(b.order));
  const places = sorted.map(({ name, at, count }, index) => ({
    name, at, count, place: index < category.limit ? 1 : index - category.limit + 2,
  })).filter((item) => item.place <= 4);
  const draw = sorted.some((item, index) => index >= category.limit && index <= category.limit + 3 && sorted[index - 1].count === item.count);
  return { places, draw };
}
