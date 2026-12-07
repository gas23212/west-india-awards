import { activeNominations, candidateLists, finalPlaces, validateBallot } from './catalog.js';
import { error, json } from './response.js';

export function finalCategories(config) {
  if (config.selectionPhase !== 'complete') return [];
  return activeNominations(config.extras).map((item) => ({ ...item, candidates: config.candidates[item.id] ?? [] }));
}

async function ballotRows(db) {
  const { results } = await db.prepare('SELECT voter, voter_label, nomination, candidates FROM ballots ORDER BY voter_label, voter').all();
  return results;
}

function countVotes(rows, categories) {
  const groups = new Map(categories.map(({ id, candidates }) => [id, candidates.map(() => [])]));
  for (const row of rows) {
    const group = groups.get(row.nomination);
    if (!group) continue;
    for (const pick of JSON.parse(row.candidates)) group[pick]?.push(row.voter_label || 'Участник GitHub');
  }
  return groups;
}

export async function finalState(db, config, voter) {
  const phase = config.finalPhase;
  const categories = finalCategories(config);
  if (phase === 'draft') {
    return { phase, nominations: categories.map(({ candidates, ...item }) => item), choices: {} };
  }
  const vote = voter && phase === 'open'
    ? (await db.prepare('SELECT nomination, candidates FROM ballots WHERE voter = ?').bind(voter).all()).results : [];
  const choices = Object.fromEntries(vote.map(({ nomination, candidates }) => [nomination, JSON.parse(candidates)]));
  if (phase === 'open') return { phase, nominations: categories, choices };
  const counted = countVotes(await ballotRows(db), categories);
  const completed = await Promise.all(categories.map(async (category) => {
    const totals = new Map(counted.get(category.id).map((items, at) => [at, items.length]));
    const result = await finalPlaces(category, totals, config.finalSeed);
    return { ...category, result: { ...result, places: result.places.map(({ name, place }) => ({ name, place })) } };
  }));
  return { phase, nominations: completed, choices };
}

export async function finalDashboard(db, config) {
  const rows = await ballotRows(db);
  const categories = finalCategories(config);
  const groups = countVotes(rows, categories);
  return {
    phase: config.finalPhase,
    participants: new Set(rows.map(({ voter }) => voter)).size,
    nominations: categories.map((item) => ({
      ...item,
      counts: groups.get(item.id).map((voters) => ({ count: voters.length, voters })),
    })),
  };
}

export async function castFinalBallot(db, config, user, body) {
  if (!user) return error('Войди через GitHub, чтобы проголосовать.', 401);
  if (config.finalPhase !== 'open') return error('Финальное голосование сейчас закрыто.', 409);
  const choices = validateBallot(finalCategories(config), body.choices);
  if (!choices) return error('Выбери кандидата в каждой номинации и проверь число выбранных.');
  const result = await db.prepare(`
    INSERT INTO ballots (voter, nomination, candidates, voter_label)
    SELECT ?, selected.key, selected.value, ? FROM json_each(?) AS selected
    JOIN settings ON settings.id = 1 AND settings.phase = 'open'
    WHERE true
    ON CONFLICT(voter, nomination) DO UPDATE SET candidates = excluded.candidates, voter_label = excluded.voter_label
  `).bind(user.sub, user.label, JSON.stringify(choices)).run();
  return result.meta.changes ? json({ choices }) : error('Финальное голосование уже закрыто.', 409);
}

export async function manageFinal(db, config, body) {
  if (config.selectionPhase !== 'complete') return error('Сначала заверши отбор номинаций.', 409);
  if (body.action === 'close-final') {
    const result = await db.prepare("UPDATE settings SET phase = 'closed', final_seed = ? WHERE id = 1 AND phase = 'open'")
      .bind(crypto.randomUUID()).run();
    return result.meta.changes ? json({ phase: 'closed' }) : error('Финальное голосование ещё не открыто или уже закрыто.', 409);
  }
  if (config.finalPhase !== 'draft') return error('Список кандидатов зафиксирован.', 409);
  const categories = finalCategories(config);
  const lists = candidateLists(categories, body.candidates);
  if (lists.error) return error(lists.error);
  const phase = body.action === 'open-final' ? 'open' : 'draft';
  if (phase === 'open') {
    const missing = categories.find((item) => lists.candidates[item.id].length < item.limit);
    if (missing) return error('Добавь ' + (missing.limit === 2 ? 'минимум двух кандидатов' : 'кандидата') + ' в номинацию «' + missing.name + '».', 409);
  }
  const result = await db.prepare(`
    UPDATE settings SET candidates = ?, phase = ?, maintenance = CASE WHEN ? = 'open' THEN 0 ELSE maintenance END
    WHERE id = 1 AND phase = 'draft' AND selection_phase = 'complete'
  `).bind(JSON.stringify(lists.candidates), phase, phase).run();
  return result.meta.changes ? json({ phase }) : error('Список кандидатов зафиксирован.', 409);
}
