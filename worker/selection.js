import { defaultPool, finalistsCount, rankSelection, selectionWinners, validSelection } from './catalog.js';
import { error, json } from './response.js';

async function selectionTotals(db, pool) {
  const { results } = await db.prepare(`
    SELECT pick.value AS id, COUNT(*) AS count
    FROM selection_ballots AS ballot JOIN json_each(ballot.choices) AS pick
    GROUP BY pick.value
  `).all();
  return rankSelection(pool, new Map(results.map((item) => [item.id, item.count])));
}

export async function selectionState(db, config, voter) {
  const phase = config.selectionPhase;
  const pool = config.pool;
  const vote = voter && phase === 'open'
    ? await db.prepare('SELECT choices FROM selection_ballots WHERE voter = ?').bind(voter).first()
    : null;
  const state = { phase, pool, limit: finalistsCount, choices: vote ? JSON.parse(vote.choices) : [], winners: phase === 'complete' ? config.extras : [] };
  if (phase === 'complete' && config.poolIds.length) {
    const totals = await selectionTotals(db, pool);
    state.results = totals.results;
    state.draw = totals.tied.length > 0;
  }
  return state;
}

export async function castSelectionBallot(db, config, user, body) {
  if (!user) return error('Войди через GitHub, чтобы проголосовать.', 401);
  if (config.selectionPhase !== 'open') return error('Отбор сейчас закрыт.', 409);
  const { choices } = body;
  if (!validSelection(choices, config.poolIds, 1, finalistsCount)) {
    return error('Выбери от одной до шести дополнительных номинаций.');
  }
  const result = await db.prepare(`
    INSERT INTO selection_ballots (voter, choices, voter_label)
    SELECT ?, ?, ? FROM settings WHERE id = 1 AND selection_phase = 'open'
    ON CONFLICT(voter) DO UPDATE SET choices = excluded.choices, voter_label = excluded.voter_label
  `).bind(user.sub, JSON.stringify(choices), user.label).run();
  return result.meta.changes ? json({ choices }) : error('Отбор уже закрыт.', 409);
}

export async function manageSelection(db, config, action) {
  if (action === 'start-selection') {
    const result = await db.prepare(`
      UPDATE settings SET selection_phase = 'open', selection_pool = ?
      WHERE id = 1 AND phase = 'draft' AND selection_phase = 'draft'
    `).bind(JSON.stringify(defaultPool)).run();
    return result.meta.changes ? json({ phase: 'open' }) : error('Отбор уже был открыт.', 409);
  }
  if (config.selectionPhase === 'open') {
    // Freeze submitted ballots before tallying votes and drawing any tied places.
    const freeze = await db.prepare(`
      UPDATE settings SET selection_phase = 'review'
      WHERE id = 1 AND selection_phase = 'open' AND (
        SELECT COUNT(DISTINCT pick.value)
        FROM selection_ballots AS ballot JOIN json_each(ballot.choices) AS pick
      ) >= ?
    `).bind(finalistsCount).run();
    if (!freeze.meta.changes) return error('Для итога нужны голоса хотя бы за шесть разных номинаций.', 409);
  } else if (config.selectionPhase !== 'review') {
    return error('Подвести итоги можно после открытия отбора.', 409);
  }
  const winners = selectionWinners(await selectionTotals(db, config.pool));
  const result = await db.prepare(`
    UPDATE settings SET extras = ?, selection_phase = 'complete' WHERE id = 1 AND selection_phase = 'review'
  `).bind(JSON.stringify(winners)).run();
  return result.meta.changes ? json({ phase: 'complete', winners }) : error('Итоги уже утверждены.', 409);
}
