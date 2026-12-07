const demoKey = 'west-india:two-stage-demo';
let stored;
try {
  stored = JSON.parse(localStorage.getItem(demoKey) ?? 'null');
} catch {
  stored = null;
}
const demoData = {
  phase: 'open', choices: [], finalists: [], maintenance: false,
  finalPhase: 'draft', candidates: {}, ballots: {}, finalSeed: '', suggestions: [], ...stored,
};
const demoPool = selectionPool(defaultPool, nominations);

function persist() {
  try {
    localStorage.setItem(demoKey, JSON.stringify(demoData));
  } catch {
    // The local file still works for the open tab when storage is unavailable.
  }
}

function demoCategories() {
  return demoData.phase === 'complete'
    ? activeNominations(demoData.finalists).map((item) => ({ ...item, candidates: demoData.candidates[item.id] ?? [] }))
    : [];
}

function demoCount(id, at) {
  return Number(demoData.ballots[id]?.includes(at) ?? false);
}

async function demoFinalState() {
  const phase = demoData.finalPhase;
  const categories = demoCategories();
  const view = await Promise.all(categories.map(async (category) => {
    if (phase === 'draft') {
      const { candidates, ...item } = category;
      return item;
    }
    if (phase !== 'closed') return category;
    const counts = new Map(category.candidates.map((_, at) => [at, demoCount(category.id, at)]));
    const result = await finalPlaces(category, counts, demoData.finalSeed);
    return { ...category, result };
  }));
  return { phase, nominations: view, choices: demoData.ballots };
}

function demoDashboard() {
  return {
    phase: demoData.phase, finalists: demoData.finalists, maintenance: demoData.maintenance,
    participants: Number(demoData.choices.length > 0),
    suggestions: demoData.suggestions,
    nominations: demoPool.map(({ id, name }) => {
      const picked = demoData.choices.includes(id);
      return { id, name, count: Number(picked), voters: picked ? [{ label: 'Демо-участник', choices: demoData.choices }] : [] };
    }),
    final: {
      phase: demoData.finalPhase, participants: Number(Object.keys(demoData.ballots).length > 0),
      nominations: demoCategories().map((item) => ({
        ...item, counts: item.candidates.map((_, at) => {
          const count = demoCount(item.id, at);
          return { count, voters: count ? ['Демо-участник'] : [] };
        }),
      })),
    },
  };
}

function manageDemo(body) {
  if (body.action === 'close-selection' && demoData.phase === 'open') {
    if (demoData.choices.length < finalistsCount) throw new Error('В демо нужен голос за шесть номинаций.');
    const totals = rankSelection(demoPool, new Map(demoData.choices.map((id) => [id, 1])));
    demoData.finalists = selectionWinners(totals);
    demoData.phase = 'complete';
    for (const { id } of activeNominations(demoData.finalists)) {
      demoData.candidates[id] = ['Демо-кандидат 1', 'Демо-кандидат 2', 'Демо-кандидат 3', 'Демо-кандидат 4', 'Демо-кандидат 5'];
    }
  } else if (body.action === 'maintenance' && demoData.phase === 'complete' && demoData.finalPhase === 'draft') {
    demoData.maintenance = body.enabled === true;
  } else if (['save-candidates', 'open-final'].includes(body.action) && demoData.phase === 'complete' && demoData.finalPhase === 'draft') {
    const categories = demoCategories();
    const lists = candidateLists(categories, body.candidates);
    if (lists.error) throw new Error(lists.error);
    if (body.action === 'open-final') {
      if (categories.some(({ id, limit }) => lists.candidates[id].length < limit)) throw new Error('Добавь кандидатов во все номинации.');
      demoData.finalPhase = 'open';
      demoData.maintenance = false;
    }
    demoData.candidates = lists.candidates;
  } else if (body.action === 'close-final' && demoData.finalPhase === 'open') {
    demoData.finalPhase = 'closed';
    demoData.finalSeed = crypto.randomUUID();
  } else {
    throw new Error('Это действие сейчас недоступно в демо.');
  }
  persist();
  return { phase: demoData.phase, finalPhase: demoData.finalPhase, maintenance: demoData.maintenance };
}

window.westIndiaDemo = async (path, body) => {
  if (path === '/api/state') return {
    phase: demoData.phase, pool: demoPool, limit: finalistsCount, choices: demoData.choices,
    main, final: await demoFinalState(), maintenance: demoData.maintenance,
    user: { label: 'Демо-участник', admin: true },
  };
  if (path === '/api/selection') {
    if (demoData.phase !== 'open') throw new Error('Отбор завершён.');
    if (!validSelection(body.choices, defaultPool, 1, finalistsCount)) throw new Error('Выбери от одной до шести дополнительных номинаций.');
    demoData.choices = [...body.choices];
    persist();
    return { choices: demoData.choices };
  }
  if (path === '/api/vote') {
    if (demoData.finalPhase !== 'open') throw new Error('Финальное голосование закрыто.');
    const choices = validateBallot(demoCategories(), body.choices);
    if (!choices) throw new Error('Сделай выбор в каждой номинации.');
    demoData.ballots = choices;
    persist();
    return { choices };
  }
  if (path === '/api/suggest') {
    const nominationOptions = demoData.phase === 'complete' ? demoCategories() : [...main, ...demoPool];
    const entry = prepareSuggestion(body, nominationOptions);
    if (!entry) throw new Error('Проверь предложение и выбранную номинацию.');
    const alreadySent = demoData.suggestions.some(({ kind, nomination, nameKey }) => kind === entry.kind && nomination === entry.nomination && nameKey === entry.nameKey);
    if (!alreadySent) {
      demoData.suggestions.unshift(entry);
      persist();
    }
    return { alreadySent };
  }
  if (path === '/api/admin') return body === undefined ? demoDashboard() : manageDemo(body);
  throw new Error('Это действие недоступно в демо.');
};
