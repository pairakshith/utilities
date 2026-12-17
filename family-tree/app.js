// Family tree application: data, rendering, storage, and interactions.
(function () {
  const SAMPLE_MODE = new URLSearchParams(window.location.search).get('sample') === '1';
  const STORAGE_KEY = SAMPLE_MODE ? 'familyTreeSample_v1' : 'familyTreeData_v3';
  const LEGACY_KEYS = SAMPLE_MODE ? [] : ['familyTreeData_v2', 'familyTreeData_v1'];
  const BOARDS_KEY = 'familyTreeBoards_v1';
  const ACTIVE_BOARD_KEY = 'familyTreeActiveBoard_v1';
  const THEME_KEY = 'familyTreeTheme_v1';
  const CANVAS_PAN_PADDING = 24;

  let people = [];
  let cardOffsets = {};
  let boards = [];
  let activeBoardId = '';
  let legacyTreeRaw = null;
  let boardNameMode = 'create';
  let boardPendingDeleteId = '';
  let activeCardDrag = null;
  let suppressCardClickId = '';
  let scale = 1;
  let editingId = null;
  let editTempSpouses = [];
  let editTempSibs = [];
  let selectedId = null;
  let coupleCtx = null;
  let focusPersonId = null;
  let perspectiveId = '';
  let searchQuery = '';
  let searchedPersonId = null;
  let hoveredPersonId = null;
  let printViewState = null;
  const collapsedPersonIds = new Set();
  let viewCollapsedPersonIds = new Set();
  let childIdsByParent = new Map();

  const $ = id => document.getElementById(id);
  const byId = id => people.find(p => p.id === id);
  const boardStorageKey = id => `familyTreeBoardData_v1_${id}`;
  const layoutStorageKey = () => SAMPLE_MODE
    ? 'familyTreeSampleLayout_v1'
    : `familyTreeBoardLayout_v1_${activeBoardId}`;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function applyThemePreference(theme, persist) {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    else root.removeAttribute('data-theme');
    $('themeSelect').value = theme;
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch (e) {
        showToast('Theme changed, but could not be saved in browser storage.');
      }
    }
  }

  function initializeTheme() {
    let theme = 'system';
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') theme = saved;
    } catch (e) {
      showToast('Could not read the saved color theme.');
    }
    applyThemePreference(theme, false);
  }

  function displayName(p) {
    if (!p) return '';
    return p.surname ? `${p.name} ${p.surname}` : p.name;
  }

  function normalizeRecord(raw) {
    const spouses = [];
    if (Array.isArray(raw.spouses)) {
      raw.spouses.forEach(s => { if (s && !spouses.includes(String(s))) spouses.push(String(s)); });
    }
    if (raw.spouse && !spouses.includes(String(raw.spouse))) {
      spouses.push(String(raw.spouse));
    }

    const marriages = {};
    if (raw.marriages && typeof raw.marriages === 'object') {
      Object.keys(raw.marriages).forEach(k => {
        const m = raw.marriages[k];
        if (m && typeof m === 'object') {
          marriages[k] = {
            date: String(m.date || '').trim(),
            place: String(m.place || '').trim(),
            notes: String(m.notes || '').trim()
          };
        }
      });
    }
    if (raw.marriage && typeof raw.marriage === 'object' && spouses.length) {
      const firstSpouse = spouses[0];
      if (!marriages[firstSpouse]) {
        marriages[firstSpouse] = {
          date: String(raw.marriage.date || '').trim(),
          place: String(raw.marriage.place || '').trim(),
          notes: String(raw.marriage.notes || '').trim()
        };
      }
    }

    return {
      id: String(raw.id || uid()),
      name: String(raw.name || '').trim(),
      surname: String(raw.surname || '').trim(),
      gender: ['Male', 'Female'].includes(raw.gender) ? raw.gender : '',
      born: String(raw.born || '').trim(),
      died: String(raw.died || '').trim(),
      father: raw.father ? String(raw.father) : '',
      mother: raw.mother ? String(raw.mother) : '',
      spouses,
      marriages,
      sibs: Array.isArray(raw.sibs) ? raw.sibs.map(String) : [],
      gen: Number.isFinite(Number(raw.gen)) ? Number(raw.gen) : 1,
      place: String(raw.place || '').trim(),
      profession: String(raw.profession || '').trim(),
      notes: String(raw.notes || '').trim()
    };
  }

  function getSpousesOf(p) {
    if (!p) return [];
    return (p.spouses || []).map(byId).filter(Boolean);
  }

  function getMarriageInfo(aId, bId) {
    const pa = byId(aId);
    const pb = byId(bId);
    return (pa && pa.marriages && pa.marriages[bId]) || (pb && pb.marriages && pb.marriages[aId]) || {};
  }

  function linkSpouses(aId, bId) {
    if (!aId || !bId || aId === bId) return;
    const pa = byId(aId);
    const pb = byId(bId);
    if (!pa || !pb) return;
    if (!pa.spouses.includes(bId)) pa.spouses.push(bId);
    if (!pb.spouses.includes(aId)) pb.spouses.push(aId);
  }

  function unlinkSpouses(aId, bId) {
    const pa = byId(aId);
    const pb = byId(bId);
    if (pa) pa.spouses = (pa.spouses || []).filter(id => id !== bId);
    if (pb) pb.spouses = (pb.spouses || []).filter(id => id !== aId);
  }

  function linkSiblings(aId, bId) {
    if (!aId || !bId || aId === bId) return;
    const pa = byId(aId);
    const pb = byId(bId);
    if (!pa || !pb) return;
    if (!pa.sibs.includes(bId)) pa.sibs.push(bId);
    if (!pb.sibs.includes(aId)) pb.sibs.push(aId);
  }

  function unlinkSiblings(aId, bId) {
    const pa = byId(aId);
    const pb = byId(bId);
    if (pa) pa.sibs = (pa.sibs || []).filter(id => id !== bId);
    if (pb) pb.sibs = (pb.sibs || []).filter(id => id !== aId);
  }

  function getAllBloodSiblings(personId) {
    const visited = new Set([personId]);
    const queue = [personId];
    while (queue.length) {
      const currId = queue.shift();
      const curr = byId(currId);
      if (!curr) continue;
      people.forEach(other => {
        if (visited.has(other.id)) return;
        const shareFather = curr.father && other.father === curr.father;
        const shareMother = curr.mother && other.mother === curr.mother;
        const manualLink = (curr.sibs || []).includes(other.id) || (other.sibs || []).includes(curr.id);
        if (shareFather || shareMother || manualLink) {
          visited.add(other.id);
          queue.push(other.id);
        }
      });
    }
    visited.delete(personId);
    return [...visited].map(byId).filter(Boolean);
  }

  function sanitizeGraph() {
    const validIds = new Set(people.map(p => p.id));
    people.forEach(p => {
      if (p.father && (!validIds.has(p.father) || p.father === p.id)) p.father = '';
      if (p.mother && (!validIds.has(p.mother) || p.mother === p.id || p.mother === p.father)) p.mother = '';
      p.spouses = [...new Set((p.spouses || []).filter(id => validIds.has(id) && id !== p.id))];
      p.sibs = [...new Set((p.sibs || []).filter(id => validIds.has(id) && id !== p.id))];
    });

    // Ensure symmetric spouse and sibling links (supports multiple spouses!)
    people.forEach(p => {
      p.spouses.forEach(sid => {
        const s = byId(sid);
        if (s && !s.spouses.includes(p.id)) s.spouses.push(p.id);
      });
      p.sibs.forEach(sid => {
        const s = byId(sid);
        if (s && !s.sibs.includes(p.id)) s.sibs.push(p.id);
      });
    });

    // Propagate known parents across full/linked siblings when unambiguous
    people.forEach(p => {
      const cluster = [p, ...getAllBloodSiblings(p.id)];
      const fathers = [...new Set(cluster.map(m => m.father).filter(Boolean))];
      const mothers = [...new Set(cluster.map(m => m.mother).filter(Boolean))];
      if (fathers.length === 1) {
        cluster.forEach(m => { if (!m.father && m.id !== fathers[0]) m.father = fathers[0]; });
      }
      if (mothers.length === 1) {
        cluster.forEach(m => { if (!m.mother && m.id !== mothers[0]) m.mother = mothers[0]; });
      }
    });

    // Prevent ancestor cycles
    people.forEach(p => {
      const visited = new Set([p.id]);
      const stack = [p.father, p.mother].filter(Boolean);
      while (stack.length) {
        const curr = stack.pop();
        if (visited.has(curr)) {
          if (p.father === curr) p.father = '';
          if (p.mother === curr) p.mother = '';
          continue;
        }
        visited.add(curr);
        const anc = byId(curr);
        if (anc) {
          if (anc.father) stack.push(anc.father);
          if (anc.mother) stack.push(anc.mother);
        }
      }
    });
  }

  function load() {
    try {
      let raw = SAMPLE_MODE
        ? localStorage.getItem(STORAGE_KEY)
        : localStorage.getItem(boardStorageKey(activeBoardId));
      if (!raw && !SAMPLE_MODE && activeBoardId === 'main') {
        raw = legacyTreeRaw;
        if (!raw) {
          for (const k of [STORAGE_KEY, ...LEGACY_KEYS]) {
            raw = localStorage.getItem(k);
            if (raw) break;
          }
        }
      }
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(normalizeRecord).filter(p => p.name);
    } catch (e) {
      return [];
    }
  }

  function saveData() {
    try {
      const key = SAMPLE_MODE ? STORAGE_KEY : boardStorageKey(activeBoardId);
      localStorage.setItem(key, JSON.stringify(people));
    } catch (e) {
      showToast('Could not save this page. Browser storage may be full or unavailable.');
    }
  }

  function normalizeCardOffsets(raw) {
    const offsets = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return offsets;
    Object.keys(raw).forEach(id => {
      const position = raw[id];
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
      if (Math.abs(position.x) > 10000 || Math.abs(position.y) > 10000) return;
      offsets[id] = { x: position.x, y: position.y };
    });
    return offsets;
  }

  function loadCardOffsets() {
    try {
      cardOffsets = normalizeCardOffsets(JSON.parse(localStorage.getItem(layoutStorageKey()) || '{}'));
    } catch (e) {
      cardOffsets = {};
      showToast('Saved card positions could not be loaded.');
    }
  }

  function saveCardOffsets() {
    try {
      localStorage.setItem(layoutStorageKey(), JSON.stringify(cardOffsets));
    } catch (e) {
      showToast('Could not save card positions. Browser storage may be full or unavailable.');
    }
  }

  function applyCardOffset(cardEl, personId) {
    const offset = cardOffsets[personId] || { x: 0, y: 0 };
    cardEl.style.setProperty('--offset-x', `${offset.x}px`);
    cardEl.style.setProperty('--offset-y', `${offset.y}px`);
  }

  function getClientBounds(element) {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    };
  }

  function cardOverlapArea(a, b) {
    const clearance = 8;
    const width = Math.max(0, Math.min(a.right, b.right + clearance) - Math.max(a.left, b.left - clearance));
    const height = Math.max(0, Math.min(a.bottom, b.bottom + clearance) - Math.max(a.top, b.top - clearance));
    return width * height;
  }

  function getCardCollisionState(cardEl, unitElement) {
    const memberElements = unitElement
      ? Array.from(unitElement.querySelectorAll('.person'))
      : [cardEl];
    const memberSet = new Set(memberElements);
    const members = memberElements.map(element => ({
      element,
      bounds: getClientBounds(element)
    }));
    const obstacles = Array.from($('stage').querySelectorAll('.person'))
      .filter(element => !memberSet.has(element))
      .map(element => ({
        element,
        bounds: getClientBounds(element)
      }));
    const initialOverlaps = members.map(member =>
      obstacles.map(obstacle => cardOverlapArea(member.bounds, obstacle.bounds))
    );
    return { members, obstacles, initialOverlaps };
  }

  function getUnitOffset(members) {
    const offsets = members.map(member => cardOffsets[member.id] || { x: 0, y: 0 });
    if (!offsets.length) return { x: 0, y: 0 };
    return offsets.reduce((sum, offset) => ({
      x: sum.x + offset.x / offsets.length,
      y: sum.y + offset.y / offsets.length
    }), { x: 0, y: 0 });
  }

  function applyUnitOffset(unitElement, memberIds) {
    const offset = getUnitOffset(memberIds.map(byId).filter(Boolean));
    unitElement.style.setProperty('--unit-offset-x', `${offset.x}px`);
    unitElement.style.setProperty('--unit-offset-y', `${offset.y}px`);
  }

  function getOffsetMoveLimits(memberIds, collisionState, unitElement) {
    const offsets = memberIds.map(id => cardOffsets[id] || { x: 0, y: 0 });
    const wrap = $('wrap');
    const wrapBounds = wrap.getBoundingClientRect();
    const scrollportLeft = wrapBounds.left + wrap.clientLeft;
    const scrollportTop = wrapBounds.top + wrap.clientTop;
    const movingBounds = unitElement
      ? unitElement.getBoundingClientRect()
      : collisionState.members[0].bounds;
    return {
      minX: Math.max(
        ...offsets.map(offset => -10000 - offset.x),
        Math.ceil((scrollportLeft - movingBounds.left - wrap.scrollLeft) / scale)
      ),
      maxX: Math.min(...offsets.map(offset => 10000 - offset.x)),
      minY: Math.max(
        ...offsets.map(offset => -10000 - offset.y),
        Math.ceil((scrollportTop - movingBounds.top - wrap.scrollTop) / scale)
      ),
      maxY: Math.min(...offsets.map(offset => 10000 - offset.y))
    };
  }

  function getCurrentCardObstacles(obstacles) {
    return obstacles.map(obstacle => ({
      ...obstacle,
      bounds: getClientBounds(obstacle.element)
    }));
  }

  function canPlaceCards(collisionState, moveX, moveY, obstacles) {
    return collisionState.members.every((member, memberIndex) => {
      const bounds = {
        left: member.bounds.left + moveX,
        right: member.bounds.right + moveX,
        top: member.bounds.top + moveY,
        bottom: member.bounds.bottom + moveY
      };
      return obstacles.every((obstacle, obstacleIndex) =>
        cardOverlapArea(bounds, obstacle.bounds) <= collisionState.initialOverlaps[memberIndex][obstacleIndex] + 0.5
      );
    });
  }

  function persistBoards() {
    try {
      localStorage.setItem(BOARDS_KEY, JSON.stringify(boards));
      localStorage.setItem(ACTIVE_BOARD_KEY, activeBoardId);
      return true;
    } catch (e) {
      showToast('Could not save page tabs. Browser storage may be full or unavailable.');
      return false;
    }
  }

  function initializeBoards() {
    const defaultBoard = { id: 'main', name: 'My Family' };
    try {
      const storedBoards = JSON.parse(localStorage.getItem(BOARDS_KEY) || 'null');
      if (Array.isArray(storedBoards)) {
        boards = storedBoards.filter(board =>
          board && typeof board.id === 'string' && /^[a-z0-9_-]+$/i.test(board.id) &&
          typeof board.name === 'string' && board.name.trim()
        ).map(board => ({ id: board.id, name: board.name.trim() }));
      }

      if (!boards.length) {
        boards = [defaultBoard];
        for (const key of [STORAGE_KEY, ...LEGACY_KEYS]) {
          const raw = localStorage.getItem(key);
          if (raw) {
            legacyTreeRaw = raw;
            try {
              localStorage.setItem(boardStorageKey(defaultBoard.id), raw);
              legacyTreeRaw = null;
            } catch (e) {
              showToast('Existing tree found, but could not move it to page storage. Changes may not persist.');
            }
            break;
          }
        }
        localStorage.setItem(BOARDS_KEY, JSON.stringify(boards));
      }

      const storedActiveId = localStorage.getItem(ACTIVE_BOARD_KEY);
      activeBoardId = boards.some(board => board.id === storedActiveId)
        ? storedActiveId
        : boards[0].id;
      localStorage.setItem(ACTIVE_BOARD_KEY, activeBoardId);
    } catch (e) {
      if (!boards.length) boards = [defaultBoard];
      activeBoardId = boards[0].id;
      showToast('Page tabs could not be loaded from browser storage.');
    }
  }

  function renderBoardTabs() {
    const workspace = $('boardWorkspace');
    workspace.hidden = SAMPLE_MODE;
    if (SAMPLE_MODE) return;

    $('boardTabs').innerHTML = boards.map(board =>
      `<button class="board-tab${board.id === activeBoardId ? ' active' : ''}" type="button" role="tab" aria-selected="${board.id === activeBoardId}" data-board-id="${esc(board.id)}">${esc(board.name)}</button>`
    ).join('');
    $('deleteBoardBtn').disabled = boards.length <= 1;
    $('renameBoardBtn').disabled = !boards.length;
  }

  function switchBoard(boardId) {
    if (!boards.some(board => board.id === boardId) || boardId === activeBoardId) return;
    activeBoardId = boardId;
    persistBoards();
    people = load();
    loadCardOffsets();
    focusPersonId = null;
    perspectiveId = '';
    clearMemberSearch();
    closeInspector();
    closePerson();
    closeCouple();
    collapsedPersonIds.clear();
    viewCollapsedPersonIds = new Set();
    renderBoardTabs();
    fixGenerations();
    build();
  }

  function addBoard() {
    openBoardNameDialog('create');
  }

  function openBoardNameDialog(mode) {
    boardNameMode = mode;
    const board = boards.find(item => item.id === activeBoardId);
    $('boardNameTitle').textContent = mode === 'create' ? 'New family page' : 'Rename family page';
    $('boardNameInput').value = mode === 'create' ? '' : (board ? board.name : '');
    $('boardNameOverlay').classList.add('open');
    $('boardNameInput').focus();
    $('boardNameInput').select();
  }

  function saveBoardName() {
    const cleanName = $('boardNameInput').value.trim().slice(0, 60);
    if (!cleanName) {
      $('boardNameInput').focus();
      return;
    }

    $('boardNameOverlay').classList.remove('open');
    if (boardNameMode === 'rename') {
      renameBoard(cleanName);
      return;
    }

    const board = {
      id: `board_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName
    };
    try {
      localStorage.setItem(boardStorageKey(board.id), '[]');
    } catch (e) {
      showToast('Could not create a page. Browser storage may be full or unavailable.');
      return;
    }
    boards.push(board);
    if (persistBoards()) {
      switchBoard(board.id);
      showToast(`Created page: ${cleanName}`);
    } else {
      boards.pop();
      try {
        localStorage.removeItem(boardStorageKey(board.id));
        localStorage.removeItem(`familyTreeBoardLayout_v1_${board.id}`);
      } catch (e) {
        showToast('Page tab was not saved and its temporary data could not be cleared.');
      }
      renderBoardTabs();
    }
  }

  function renameBoard(name) {
    const board = boards.find(item => item.id === activeBoardId);
    if (!board) return;
    const previousName = board.name;
    board.name = name;
    if (!persistBoards()) board.name = previousName;
    renderBoardTabs();
  }

  function deleteBoard() {
    if (boards.length <= 1) return;
    const board = boards.find(item => item.id === activeBoardId);
    if (!board) return;
    boardPendingDeleteId = board.id;
    $('boardDeleteMessage').textContent = `Delete "${board.name}" and all its family data? This cannot be undone.`;
    $('boardDeleteOverlay').classList.add('open');
  }

  function confirmDeleteBoard() {
    const board = boards.find(item => item.id === boardPendingDeleteId);
    $('boardDeleteOverlay').classList.remove('open');
    boardPendingDeleteId = '';
    if (!board || boards.length <= 1) return;
    const previousIndex = boards.findIndex(item => item.id === board.id);
    boards = boards.filter(item => item.id !== board.id);
    activeBoardId = boards[Math.min(previousIndex, boards.length - 1)].id;
    if (!persistBoards()) {
      boards.splice(previousIndex, 0, board);
      activeBoardId = board.id;
      renderBoardTabs();
      return;
    }
    try {
      localStorage.removeItem(boardStorageKey(board.id));
    } catch (e) {
      showToast('Page removed, but its saved data could not be cleared from browser storage.');
    }
    people = load();
    loadCardOffsets();
    focusPersonId = null;
    perspectiveId = '';
    clearMemberSearch();
    closeInspector();
    closePerson();
    closeCouple();
    collapsedPersonIds.clear();
    viewCollapsedPersonIds = new Set();
    renderBoardTabs();
    fixGenerations();
    build();
    showToast(`Deleted page: ${board.name}`);
  }

  function years(p) {
    if (p.died) return `d. ${p.died}`;
    if (p.born) return `b. ${p.born}`;
    return '';
  }

  function childrenOfCouple(aId, bId) {
    return people.filter(c => {
      if (aId && bId) {
        return (c.father === aId && c.mother === bId) || (c.father === bId && c.mother === aId);
      }
      const single = aId || bId;
      return c.father === single || c.mother === single;
    });
  }

  function getDescendantCount(personId) {
    const descendants = new Set([personId]);
    const parents = [personId];
    while (parents.length) {
      const parentId = parents.pop();
      (childIdsByParent.get(parentId) || []).forEach(childId => {
        if (descendants.has(childId)) return;
        descendants.add(childId);
        parents.push(childId);
      });
    }
    descendants.delete(personId);
    return descendants.size;
  }

  function getViewCollapsedPersonIds() {
    const collapsed = new Set(collapsedPersonIds);
    const revealAncestors = personId => {
      const pending = [personId];
      const visited = new Set();
      while (pending.length) {
        const id = pending.pop();
        if (visited.has(id)) continue;
        visited.add(id);
        const person = byId(id);
        if (!person) continue;
        [person.father, person.mother].filter(Boolean).forEach(parentId => {
          collapsed.delete(parentId);
          pending.push(parentId);
        });
      }
    };

    if (focusPersonId && byId(focusPersonId)) revealAncestors(focusPersonId);
    if (searchQuery) people.filter(matchesSearch).forEach(p => {
      revealAncestors(p.id);
    });
    return collapsed;
  }

  function treeLinkClass(personIds) {
    if (!hoveredPersonId) return 'tree-link';
    return personIds.includes(hoveredPersonId)
      ? 'tree-link is-highlighted'
      : 'tree-link is-dimmed';
  }

  function renderSearchResults() {
    const resultsEl = $('searchResults');
    const input = $('searchInput');
    if (!searchQuery) {
      resultsEl.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }

    const query = searchQuery.toLocaleLowerCase();
    const matches = people.filter(matchesSearch).sort((a, b) => {
      const aName = displayName(a).toLocaleLowerCase();
      const bName = displayName(b).toLocaleLowerCase();
      const aRank = aName === query ? 0 : aName.startsWith(query) ? 1 : 2;
      const bRank = bName === query ? 0 : bName.startsWith(query) ? 1 : 2;
      return aRank - bRank || displayName(a).localeCompare(displayName(b));
    });

    resultsEl.innerHTML = matches.length
      ? matches.map(p => {
        const meta = [p.born && `b. ${p.born}`, p.place].filter(Boolean).map(esc).join(' · ');
        return `<button type="button" class="search-result" role="option" data-search-id="${esc(p.id)}">
          <span>${esc(displayName(p))}</span>
          ${meta ? `<span class="search-result-meta">${meta}</span>` : ''}
        </button>`;
      }).join('')
      : `<div class="search-empty" role="status">No family members match "${esc(searchQuery)}".</div>`;
    resultsEl.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function clearMemberSearch() {
    searchQuery = '';
    searchedPersonId = null;
    $('searchInput').value = '';
    $('clearSearchBtn').hidden = true;
    renderSearchResults();
  }

  function selectSearchResult(id) {
    const person = byId(id);
    if (!person) return;
    searchedPersonId = person.id;
    focusPersonId = person.id;
    searchQuery = '';
    $('searchInput').value = displayName(person);
    $('clearSearchBtn').hidden = false;
    $('searchResults').hidden = true;
    $('searchInput').setAttribute('aria-expanded', 'false');
    closeInspector();
    build();
    requestAnimationFrame(() => {
      const card = Array.from($('stage').querySelectorAll('.person'))
        .find(element => element.dataset.id === person.id);
      if (card) card.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    });
  }

  function fixGenerations() {
    sanitizeGraph();
    const maxPasses = Math.max(14, people.length + 5);
    for (let pass = 0; pass < maxPasses; pass++) {
      people.forEach(p => {
        const parents = [p.father, p.mother].map(byId).filter(Boolean);
        if (parents.length) {
          p.gen = Math.max(...parents.map(x => x.gen)) + 1;
        } else {
          const linked = [...getSpousesOf(p), ...getAllBloodSiblings(p.id)];
          const withAnc = linked.find(x => x && (x.father || x.mother));
          if (withAnc) {
            p.gen = withAnc.gen;
          } else {
            const maxLinkedGen = linked.filter(Boolean).reduce((m, x) => Math.max(m, x.gen || 1), 1);
            p.gen = maxLinkedGen;
          }
        }
      });
    }
    const minGen = people.reduce((m, p) => Math.min(m, p.gen), Infinity);
    if (Number.isFinite(minGen) && minGen !== 1) {
      const shift = 1 - minGen;
      people.forEach(p => { p.gen += shift; });
    }
  }

  function isOlderThan(a, b) {
    if (!a || !b) return null;
    if (a.born && b.born && a.born !== b.born) {
      return Number(a.born) < Number(b.born);
    }
    return null;
  }

  function findBloodPath(startId, targetId) {
    if (!startId || !targetId) return null;
    if (startId === targetId) return [{ id: startId, step: 'SELF' }];

    const queue = [[{ id: startId, step: 'SELF' }]];
    const visited = new Set([startId]);

    while (queue.length) {
      const path = queue.shift();
      const curr = byId(path[path.length - 1].id);
      if (!curr) continue;

      const neighbors = [];
      if (curr.father) neighbors.push({ id: curr.father, step: 'FATHER' });
      if (curr.mother) neighbors.push({ id: curr.mother, step: 'MOTHER' });
      people.forEach(child => {
        if (child.father === curr.id || child.mother === curr.id) {
          neighbors.push({ id: child.id, step: 'CHILD' });
        }
      });
      getAllBloodSiblings(curr.id).forEach(sib => {
        neighbors.push({ id: sib.id, step: 'SIBLING' });
      });

      for (const next of neighbors) {
        if (visited.has(next.id)) continue;
        const nextPath = [...path, next];
        if (next.id === targetId) return nextPath;
        visited.add(next.id);
        queue.push(nextPath);
      }
    }
    return null;
  }

  function analyzeKinship(idA, idB) {
    const a = byId(idA);
    const b = byId(idB);
    if (!a || !b) return null;

    if (idA === idB) {
      return { kn: 'ಸ್ವತಃ (Self)', en: 'Same Person', pathText: displayName(a) };
    }

    const alreadyMarried = (a.spouses || []).includes(b.id) || (b.spouses || []).includes(a.id);
    const bloodPath = findBloodPath(idA, idB);

    const older = isOlderThan(b, a);
    const brotherKn = older === true ? 'ಅಣ್ಣ (Elder Brother)' : older === false ? 'ತಮ್ಮ (Younger Brother)' : 'ಅಣ್ಣ / ತಮ್ಮ (Brother)';
    const sisterKn = older === true ? 'ಅಕ್ಕ (Elder Sister)' : older === false ? 'ತಂಗಿ (Younger Sister)' : 'ಅಕ್ಕ / ತಂಗಿ (Sister)';

    if (bloodPath) {
      const steps = bloodPath.slice(1).map(x => x.step);
      const nodes = bloodPath.map(x => byId(x.id));
      const pattern = steps.join('-');
      const pathText = nodes.map(n => displayName(n)).join(' → ');

      if (pattern === 'FATHER') return { kn: 'ತಂದೆ', en: 'Father', pathText };
      if (pattern === 'MOTHER') return { kn: 'ತಾಯಿ', en: 'Mother', pathText };
      if (pattern === 'CHILD') {
        const kn = b.gender === 'Male' ? 'ಮಗ' : b.gender === 'Female' ? 'ಮಗಳು' : 'ಮಗು';
        const en = b.gender === 'Male' ? 'Son' : b.gender === 'Female' ? 'Daughter' : 'Child';
        return { kn, en, pathText };
      }

      if (pattern === 'FATHER-CHILD' || pattern === 'MOTHER-CHILD' || pattern === 'SIBLING') {
        const isHalf = (a.father && b.father && a.father !== b.father) || (a.mother && b.mother && a.mother !== b.mother);
        const suffix = isHalf ? ' (ಮಲ ಸಹೋದರ/ಸಹೋದರಿ)' : '';
        const kn = (b.gender === 'Male' ? brotherKn : b.gender === 'Female' ? sisterKn : 'ಸಹೋದರ / ಸಹೋದರಿ') + suffix;
        const en = (b.gender === 'Male' ? 'Brother' : b.gender === 'Female' ? 'Sister' : 'Sibling') + (isHalf ? ' (Half)' : '');
        return { kn, en, pathText };
      }

      if (pattern === 'FATHER-FATHER') return { kn: 'ಅಜ್ಜ (ತಂದೆಯ ತಂದೆ)', en: 'Paternal Grandfather', pathText };
      if (pattern === 'FATHER-MOTHER') return { kn: 'ಅಜ್ಜಿ (ತಂದೆಯ ತಾಯಿ)', en: 'Paternal Grandmother', pathText };
      if (pattern === 'MOTHER-FATHER') return { kn: 'ಅಜ್ಜ (ತಾಯಿಯ ತಂದೆ)', en: 'Maternal Grandfather', pathText };
      if (pattern === 'MOTHER-MOTHER') return { kn: 'ಅಜ್ಜಿ (ತಾಯಿಯ ತಾಯಿ)', en: 'Maternal Grandmother', pathText };
      if (pattern === 'CHILD-CHILD') {
        const kn = b.gender === 'Male' ? 'ಮೊಮ್ಮಗ' : b.gender === 'Female' ? 'ಮೊಮ್ಮಗಳು' : 'ಮೊಮ್ಮಗು';
        const en = b.gender === 'Male' ? 'Grandson' : b.gender === 'Female' ? 'Granddaughter' : 'Grandchild';
        return { kn, en, pathText };
      }

      if ((pattern === 'FATHER-FATHER-CHILD' || pattern === 'FATHER-MOTHER-CHILD' || pattern === 'FATHER-SIBLING') && b.gender === 'Male') {
        const father = nodes[1];
        const uncleOlder = isOlderThan(b, father);
        const kn = uncleOlder === true ? 'ದೊಡ್ಡಪ್ಪ' : uncleOlder === false ? 'ಚಿಕ್ಕಪ್ಪ' : 'ದೊಡ್ಡಪ್ಪ / ಚಿಕ್ಕಪ್ಪ';
        return { kn, en: 'Paternal Uncle (Father’s Brother)', pathText };
      }
      if ((pattern === 'FATHER-FATHER-CHILD' || pattern === 'FATHER-MOTHER-CHILD' || pattern === 'FATHER-SIBLING') && b.gender === 'Female') {
        return { kn: 'ಸೋದರತ್ತೆ (ಅತ್ತೆ)', en: 'Paternal Aunt (Father’s Sister)', pathText };
      }
      if ((pattern === 'MOTHER-FATHER-CHILD' || pattern === 'MOTHER-MOTHER-CHILD' || pattern === 'MOTHER-SIBLING') && b.gender === 'Male') {
        return { kn: 'ಸೋದರಮಾವ (ಮಾವ)', en: 'Maternal Uncle (Mother’s Brother)', pathText };
      }
      if ((pattern === 'MOTHER-FATHER-CHILD' || pattern === 'MOTHER-MOTHER-CHILD' || pattern === 'MOTHER-SIBLING') && b.gender === 'Female') {
        const mother = nodes[1];
        const auntOlder = isOlderThan(b, mother);
        const kn = auntOlder === true ? 'ದೊಡ್ಡಮ್ಮ' : auntOlder === false ? 'ಚಿಕ್ಕಮ್ಮ' : 'ದೊಡ್ಡಮ್ಮ / ಚಿಕ್ಕಮ್ಮ';
        return { kn, en: 'Maternal Aunt (Mother’s Sister)', pathText };
      }

      if (pattern === 'FATHER-CHILD-CHILD' || pattern === 'MOTHER-CHILD-CHILD' || pattern === 'SIBLING-CHILD') {
        const sibling = pattern === 'SIBLING-CHILD' ? nodes[1] : nodes[2];
        const sameGenderAsA = a.gender && sibling.gender && a.gender === sibling.gender;
        if (sameGenderAsA) {
          const kn = b.gender === 'Male' ? 'ಮಗ (ಸಹೋದರ/ಸಹೋದರಿಯ ಮಗ)' : 'ಮಗಳು (ಸಹೋದರ/ಸಹೋದರಿಯ ಮಗಳು)';
          return { kn, en: 'Parallel Nephew / Niece', pathText };
        } else {
          const kn = b.gender === 'Male' ? 'ಸೋದರಳಿಯ (ಅಳಿಯ)' : b.gender === 'Female' ? 'ಸೋದರ ಸೊಸೆ (ಸೊಸೆ)' : 'ಸೋದರಳಿಯ / ಸೊಸೆ';
          return { kn, en: 'Cross Nephew / Niece', pathText };
        }
      }

      const isFathersSisterChild =
        ((pattern === 'FATHER-FATHER-CHILD-CHILD' || pattern === 'FATHER-MOTHER-CHILD-CHILD') && nodes[3].gender === 'Female') ||
        (pattern === 'FATHER-SIBLING-CHILD' && nodes[2].gender === 'Female');
      const isMothersBrothersChild =
        ((pattern === 'MOTHER-FATHER-CHILD-CHILD' || pattern === 'MOTHER-MOTHER-CHILD-CHILD') && nodes[3].gender === 'Male') ||
        (pattern === 'MOTHER-SIBLING-CHILD' && nodes[2].gender === 'Male');

      if (isFathersSisterChild || isMothersBrothersChild) {
        const sideKn = isFathersSisterChild ? 'ಸೋದರತ್ತೆಯ' : 'ಸೋದರಮಾವನ';
        if (b.gender === 'Male') {
          return {
            kn: `${sideKn} ಮಗ — ಭಾವ / ಮೈದುನ`,
            en: isFathersSisterChild ? 'Paternal Aunt’s Son (Cross-Cousin)' : 'Maternal Uncle’s Son (Cross-Cousin)',
            pathText
          };
        } else if (b.gender === 'Female') {
          return {
            kn: `${sideKn} ಮಗಳು — ಅತ್ತಿಗೆ / ನಾದಿನಿ`,
            en: isFathersSisterChild ? 'Paternal Aunt’s Daughter (Cross-Cousin)' : 'Maternal Uncle’s Daughter (Cross-Cousin)',
            pathText
          };
        }
        return { kn: `${sideKn} ಮಗು (Cross-Cousin)`, en: 'Cross-Cousin', pathText };
      }

      const isFathersBrothersChild =
        ((pattern === 'FATHER-FATHER-CHILD-CHILD' || pattern === 'FATHER-MOTHER-CHILD-CHILD') && nodes[3].gender === 'Male') ||
        (pattern === 'FATHER-SIBLING-CHILD' && nodes[2].gender === 'Male');
      const isMothersSistersChild =
        ((pattern === 'MOTHER-FATHER-CHILD-CHILD' || pattern === 'MOTHER-MOTHER-CHILD-CHILD') && nodes[3].gender === 'Female') ||
        (pattern === 'MOTHER-SIBLING-CHILD' && nodes[2].gender === 'Female');

      if (isFathersBrothersChild || isMothersSistersChild) {
        const sideKn = isFathersBrothersChild ? 'ದೊಡ್ಡಪ್ಪ / ಚಿಕ್ಕಪ್ಪನ' : 'ದೊಡ್ಡಮ್ಮ / ಚಿಕ್ಕಮ್ಮನ';
        const sibKn = b.gender === 'Male' ? brotherKn : b.gender === 'Female' ? sisterKn : 'ಸಹೋದರ/ಸಹೋದರಿ';
        return {
          kn: `${sideKn} ಮಗು — ${sibKn}`,
          en: isFathersBrothersChild ? 'Parallel Cousin (Father’s Brother’s Child)' : 'Parallel Cousin (Mother’s Sister’s Child)',
          pathText
        };
      }

      const upCount = steps.filter(s => s === 'FATHER' || s === 'MOTHER').length;
      const downCount = steps.filter(s => s === 'CHILD').length;
      return {
        kn: `ರಕ್ತಸಂಬಂಧಿ (${upCount} ತಲೆಮಾರು ಮೇಲಕ್ಕೆ, ${downCount} ಕೆಳಕ್ಕೆ)`,
        en: `Extended Blood Relative (${upCount} up, ${downCount} down)`,
        pathText
      };
    }

    if (alreadyMarried) {
      const kn = b.gender === 'Male' ? 'ಪತಿ (Husband)' : b.gender === 'Female' ? 'ಪತ್ನಿ (Wife)' : 'ಸಂಗಾತಿ (Spouse)';
      return { kn, en: 'Spouse', pathText: `${displayName(a)} ♥ ${displayName(b)}` };
    }

    // Check co-wives (ಸವತಿ)
    const sharedHusband = getSpousesOf(a).find(sp => getSpousesOf(b).some(sp2 => sp2.id === sp.id));
    if (sharedHusband) {
      return {
        kn: 'ಸವತಿ / ಸಹ-ಪತ್ನಿ (Co-wife)',
        en: 'Co-spouse',
        pathText: `${displayName(a)} ↔ ${displayName(sharedHusband)} ↔ ${displayName(b)}`
      };
    }

    // Step-parent / Step-child via spouse
    for (const sp of getSpousesOf(a)) {
      if (sp.father === b.id) {
        return { kn: 'ಮಾವ (ಸಂಗಾತಿಯ ತಂದೆ)', en: 'Father-in-law', pathText: `${displayName(a)} → ${displayName(sp)} → ${displayName(b)}` };
      }
      if (sp.mother === b.id) {
        return { kn: 'ಅತ್ತೆ (ಸಂಗಾತಿಯ ತಾಯಿ)', en: 'Mother-in-law', pathText: `${displayName(a)} → ${displayName(sp)} → ${displayName(b)}` };
      }
      if (b.father === sp.id || b.mother === sp.id) {
        const kn = a.gender === 'Female' ? 'ಮಲತಾಯಿ (Step-mother)' : 'ಮಲತಂದೆ (Step-father)';
        return { kn, en: 'Step-parent', pathText: `${displayName(a)} → ${displayName(sp)} → ${displayName(b)}` };
      }
    }

    if ((a.father && getSpousesOf(byId(a.father)).some(sp => sp.id === b.id)) ||
        (a.mother && getSpousesOf(byId(a.mother)).some(sp => sp.id === b.id))) {
      const kn = b.gender === 'Female' ? 'ಮಲತಾಯಿ (Step-mother)' : 'ಮಲತಂದೆ (Step-father)';
      return { kn, en: 'Step-parent', pathText: `${displayName(a)} → Parent → ${displayName(b)}` };
    }

    const kidsOf = id => people.filter(c => c.father === id || c.mother === id);
    const aIsFemale = a.gender === 'Female';

    for (const bSpouse of getSpousesOf(b)) {
      const bSpouseChild = kidsOf(a.id).find(c => c.id === bSpouse.id);
      if (bSpouseChild) {
        const kn = bSpouseChild.gender === 'Female' && b.gender === 'Male'
          ? 'ಅಳಿಯ (Aliya)'
          : bSpouseChild.gender === 'Male' && b.gender === 'Female'
            ? 'ಸೊಸೆ (Sose)'
            : 'ಅಳಿಯ / ಸೊಸೆ (In-law)';
        return { kn, en: 'Child’s Spouse (In-law)', pathText: `${displayName(a)} → ${displayName(bSpouse)} → ${displayName(b)}` };
      }
    }

    for (const aSpouse of getSpousesOf(a)) {
      if (getAllBloodSiblings(aSpouse.id).some(x => x.id === b.id)) {
        let kn, en;
        if (b.gender === 'Male') {
          kn = aIsFemale ? 'ಮೈದುನ (Maidun)' : 'ಭಾವ (Bhava)';
          en = aIsFemale ? 'Brother-in-law (Husband’s brother)' : 'Brother-in-law (Wife’s brother)';
        } else {
          kn = aIsFemale ? 'ನಾದಿನಿ (Naadini)' : 'ಸಂಗಾತಿಯ ಸಹೋದರಿ (Spouse’s sister)';
          en = aIsFemale ? 'Sister-in-law (Husband’s sister)' : 'Spouse’s sister';
        }
        return { kn, en, pathText: `${displayName(a)} → ${displayName(aSpouse)} → ${displayName(b)}` };
      }
    }

    const sibWithB = getAllBloodSiblings(a.id).find(x => getSpousesOf(x).some(sp => sp.id === b.id));
    if (sibWithB) {
      let kn, en;
      if (b.gender === 'Male') {
        kn = 'ಭಾವ (Bhava)'; en = 'Brother-in-law (Sister’s husband)';
      } else if (aIsFemale) {
        kn = 'ಓರಗಿತ್ತಿ (Oragitti)'; en = 'Sister-in-law (Brother’s wife)';
      } else {
        kn = 'ಅತ್ತಿಗೆ (Attige)'; en = 'Sister-in-law (Brother’s wife)';
      }
      return { kn, en, pathText: `${displayName(a)} → ${displayName(sibWithB)} → ${displayName(b)}` };
    }

    return {
      kn: 'ನೇರ ರಕ್ತಸಂಬಂಧವಿಲ್ಲ (ಬೇರೆ ಕುಟುಂಬ)',
      en: 'No Direct Blood Relation Found',
      pathText: `${displayName(a)} · ${displayName(b)}`
    };
  }

  function getVisiblePeople() {
    let focusedPeople = people;
    if (!focusPersonId || !byId(focusPersonId)) {
      focusPersonId = null;
    } else {
      const keep = new Set([focusPersonId]);
      let focusChanged = true;
      while (focusChanged) {
        focusChanged = false;
        people.forEach(p => {
          if (!keep.has(p.id)) return;
          if (p.father && !keep.has(p.father)) { keep.add(p.father); focusChanged = true; }
          if (p.mother && !keep.has(p.mother)) { keep.add(p.mother); focusChanged = true; }
          (p.spouses || []).forEach(sid => {
            if (!keep.has(sid)) { keep.add(sid); focusChanged = true; }
          });
          getAllBloodSiblings(p.id).forEach(s => {
            if (!keep.has(s.id)) { keep.add(s.id); focusChanged = true; }
          });
        });
        people.forEach(c => {
          if (!keep.has(c.id) && ((c.father && keep.has(c.father)) || (c.mother && keep.has(c.mother)))) {
            keep.add(c.id);
            focusChanged = true;
          }
        });
      }
      focusedPeople = people.filter(p => keep.has(p.id));
    }
    const hidden = new Set();
    let collapseChanged = true;
    while (collapseChanged) {
      collapseChanged = false;
      focusedPeople.forEach(p => {
        if (hidden.has(p.id)) return;
        if ([p.father, p.mother].some(parentId =>
          parentId && (viewCollapsedPersonIds.has(parentId) || hidden.has(parentId))
        )) {
          hidden.add(p.id);
          collapseChanged = true;
        }
      });
    }
    return focusedPeople.filter(p => !hidden.has(p.id));
  }

  function matchesSearch(p) {
    if (!searchQuery) return false;
    const q = searchQuery.toLowerCase();
    return [p.name, p.surname, p.place, p.profession, p.notes, p.born, p.died]
      .some(val => String(val || '').toLowerCase().includes(q));
  }

  function openInspector(id) {
    const p = byId(id);
    if (!p) {
      closeInspector();
      return;
    }
    selectedId = id;
    $('inspName').textContent = displayName(p);
    $('inspPerspBtn').textContent = perspectiveId === id ? 'Clear Perspective' : 'Set Perspective';
    const bits = [
      p.gender === 'Male' ? 'Man' : p.gender === 'Female' ? 'Woman' : '',
      years(p),
      p.place,
      p.profession
    ].filter(Boolean);
    $('inspMeta').textContent = bits.join(' · ') || 'No extra details yet';
    $('inspNotes').textContent = p.notes || '';
    $('inspNotes').hidden = !p.notes;

    const spouses = getSpousesOf(p);
    if (spouses.length) {
      $('inspSpousesWrap').hidden = false;
      $('inspSpousesList').innerHTML = spouses.map(s =>
        `<span class="rel-pill" data-jump-id="${s.id}">${esc(displayName(s))}<span class="unlink-x" data-unlink-spouse="${s.id}" title="Unlink spouse">&times;</span></span>`
      ).join('');
    } else {
      $('inspSpousesWrap').hidden = true;
    }

    const sibs = getAllBloodSiblings(p.id);
    if (sibs.length) {
      $('inspSibsWrap').hidden = false;
      $('inspSibsList').innerHTML = sibs.map(s =>
        `<span class="rel-pill" data-jump-id="${s.id}">${esc(displayName(s))}<span class="unlink-x" data-unlink-sib="${s.id}" title="Unlink manual sibling">&times;</span></span>`
      ).join('');
    } else {
      $('inspSibsWrap').hidden = true;
    }

    // Populate existing people dropdown in Inspector
    const others = people
      .filter(x => x.id !== p.id)
      .sort((a, b) => displayName(a).localeCompare(displayName(b)));
    $('linkExistingTarget').innerHTML = others.length
      ? others.map(x => `<option value="${x.id}">${esc(displayName(x))}${x.born ? ' (' + esc(x.born) + ')' : ''}</option>`).join('')
      : '<option value="">No other members</option>';

    $('inspectorDrawer').classList.add('open');
    document.querySelectorAll('.person').forEach(el => {
      el.classList.toggle('selected-card', el.dataset.id === id);
    });
  }

  function closeInspector() {
    selectedId = null;
    $('inspectorDrawer').classList.remove('open');
    document.querySelectorAll('.person.selected-card').forEach(el => el.classList.remove('selected-card'));
  }

  function updateZoomUI() {
    $('stage').style.transform = `scale(${scale})`;
    $('zoomLabel').textContent = `${Math.round(scale * 100)}%`;
    drawLines();
  }

  function setZoom(nextScale) {
    scale = Math.min(1.6, Math.max(0.55, Number(nextScale.toFixed(2))));
    updateZoomUI();
  }

  function updateFocusBanner() {
    const banner = $('focusBanner');
    const messages = [];
    if (focusPersonId && byId(focusPersonId)) {
      const target = byId(focusPersonId);
      messages.push(`Showing connected family line for <strong>${esc(displayName(target))}</strong>`);
    } else {
      focusPersonId = null;
    }

    if (perspectiveId && byId(perspectiveId)) {
      const target = byId(perspectiveId);
      messages.push(`Relationship labels from <strong>${esc(displayName(target))}</strong>`);
    } else {
      perspectiveId = '';
    }

    $('focusText').innerHTML = messages.join('<br>');
    $('clearFocusBtn').hidden = !focusPersonId;
    $('clearPerspectiveBtn').hidden = !perspectiveId;
    if (messages.length) {
      banner.classList.add('active');
    } else {
      banner.classList.remove('active');
    }
  }

  function syncPerspectiveDropdown() {
    const sel = $('perspectiveSelect');
    const prev = perspectiveId;
    const opts = people
      .slice()
      .sort((a, b) => displayName(a).localeCompare(displayName(b)))
      .map(p => `<option value="${p.id}">ನೋಟ: ${esc(displayName(p))}</option>`)
      .join('');
    sel.innerHTML = `<option value="">ಸಂಬಂಧ ನೋಟ (Perspective: Off)</option>` + opts;
    if (prev && byId(prev)) {
      sel.value = prev;
    } else {
      perspectiveId = '';
      sel.value = '';
    }
  }

  function card(p) {
    const meta = [years(p), p.place, p.profession].filter(Boolean).map(esc).join('<br>');
    const genderCls = p.gender === 'Male' ? 'male' : p.gender === 'Female' ? 'female' : '';
    const hitCls = matchesSearch(p) || p.id === searchedPersonId ? 'highlight' : '';
    const selCls = selectedId === p.id ? 'selected-card' : '';
    const descendantCount = getDescendantCount(p.id);
    const isCollapsed = viewCollapsedPersonIds.has(p.id);
    const collapseToggle = descendantCount
      ? `<button type="button" class="collapse-toggle" data-collapse-id="${p.id}" aria-expanded="${!isCollapsed}" aria-label="${isCollapsed ? 'Expand' : 'Collapse'} ${descendantCount} descendants" title="${isCollapsed ? 'Expand' : 'Collapse'} ${descendantCount} descendants">${isCollapsed ? '+' : '-'}${descendantCount}</button>`
      : '';

    let relBadge = '';
    if (perspectiveId && byId(perspectiveId)) {
      if (perspectiveId === p.id) {
        relBadge = `<div class="rel-tag">ನಾನು / Selected</div>`;
      } else {
        const rel = analyzeKinship(perspectiveId, p.id);
        if (rel) {
          const shortKn = rel.kn.split('—')[0].trim();
          relBadge = `<div class="rel-tag" title="${esc(rel.en)}">${esc(shortKn)}</div>`;
        }
      }
    }

    return `<div class="person ${genderCls} ${hitCls} ${selCls}" data-id="${p.id}">
      ${collapseToggle}
      <div class="pname">${esc(displayName(p))}</div>
      ${meta ? `<div class="pmeta">${meta}</div>` : ''}
      ${relBadge}
    </div>`;
  }

  function renderHubHtml(aId, bId, visiblePeople) {
    const kids = childrenOfCouple(aId, bId).filter(c => visiblePeople.some(vp => vp.id === c.id)).length;
    const m = getMarriageInfo(aId, bId);
    const filled = Boolean(m.date || m.place || m.notes);
    const parts = [];
    if (m.date) parts.push('Married ' + esc(m.date));
    if (kids) parts.push(kids + ' child' + (kids > 1 ? 'ren' : ''));
    const note = parts.length ? `<span class="hub-note">${parts.join(' · ')}</span>` : '';
    return `<div class="bar"></div>
      <button type="button" class="hub ${filled ? 'filled' : ''}" data-a="${aId}" data-b="${bId}" aria-label="Couple details">&bull;${note}</button>
      <div class="bar"></div>`;
  }

  // Renders either a single couple `[left] — [hub] — [right]` OR a multi-spouse unit
  function renderMarriageUnit(primary, spousesList, visiblePeople, swapSingleCouple) {
    if (spousesList.length === 1) {
      const s = spousesList[0];
      const leftPerson = swapSingleCouple ? s : primary;
      const rightPerson = swapSingleCouple ? primary : s;
      return `<div class="couple">
        ${card(leftPerson)}
        ${renderHubHtml(primary.id, s.id, visiblePeople)}
        ${card(rightPerson)}
      </div>`;
    }

    const spousesHtml = spousesList.map((sp, idx) => `
      <div class="multi-spouse-item" data-m-idx="${idx}">
        ${renderHubHtml(primary.id, sp.id, visiblePeople)}
        ${card(sp)}
      </div>
    `).join('');

    return `<div class="multi-spouse-cluster" data-primary="${primary.id}">
      <div class="multi-spouse-primary">${card(primary)}</div>
      <div class="multi-spouse-row">${spousesHtml}</div>
    </div>`;
  }

  function build() {
    $('memberCount').textContent = `${people.length} ${people.length === 1 ? 'member' : 'members'}`;
    syncPerspectiveDropdown();
    updateFocusBanner();
    if (searchQuery && !$('searchResults').hidden) renderSearchResults();

    const stage = $('stage');
    viewCollapsedPersonIds = getViewCollapsedPersonIds();
    childIdsByParent = new Map();
    people.forEach(child => {
      [child.father, child.mother].filter(Boolean).forEach(parentId => {
        const children = childIdsByParent.get(parentId) || [];
        children.push(child.id);
        childIdsByParent.set(parentId, children);
      });
    });
    const visiblePeople = getVisiblePeople();

    if (!people.length) {
      $('hint').textContent = '';
      closeInspector();
      stage.innerHTML = `<div class="empty">
        <h2>ವಂಶವೃಕ್ಷ ಪ್ರಾರಂಭಿಸಿ · Start Family Tree</h2>
        <div>Add the oldest family member first, then link their spouse(s), siblings, and children—or open the sample tree in a separate tab.</div>
        <div class="btn-row">
          <button class="primary" id="emptyAdd">+ Add first person</button>
          <button id="emptySample">Load sample tree</button>
        </div>
      </div>`;
      $('emptyAdd').addEventListener('click', () => openPerson());
      $('emptySample').textContent = SAMPLE_MODE ? 'Reload sample tree' : 'Open sample tree in new tab';
      $('emptySample').addEventListener('click', SAMPLE_MODE ? loadSampleData : openSampleTree);
      return;
    }

    $('hint').textContent = 'Top-down family tree · Siblings stay grouped by parents · Hover a member to trace links · Click to view details · Use +N / -N to collapse descendants';

    const gens = [...new Set(visiblePeople.map(p => p.gen))].sort((a, b) => a - b);
    stage.innerHTML = '<svg id="lines"></svg><div class="tree-layout"></div>';
    const treeLayout = stage.querySelector('.tree-layout');
    const rowPos = {};

    const parentKey = p => {
      const ps = [p.father, p.mother]
        .map(id => id ? rowPos[id] : undefined)
        .filter(Number.isFinite);
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 1e9;
    };

    gens.forEach(g => {
      const row = visiblePeople.filter(p => p.gen === g);
      const rowIds = new Set(row.map(p => p.id));
      const connectorGroups = new Set();
      visiblePeople.filter(child => child.gen === g + 1).forEach(child => {
        const parentIds = [child.father, child.mother]
          .filter(id => id && byId(id) && byId(id).gen === g)
          .sort();
        if (parentIds.length) connectorGroups.add(parentIds.join('|'));
      });
      const rowStyle = ` style="margin-bottom:${connectorGroups.size ? 76 : 0}px"`;
      const bornCmp = (a, b) => (a.born || '9999').localeCompare(b.born || '9999') || a.name.localeCompare(b.name);

      // Group blood siblings into clusters
      const seenSib = new Set();
      const sibClusters = [];
      row.slice().sort((a, b) => {
        const aHasParents = Boolean(a.father || a.mother);
        const bHasParents = Boolean(b.father || b.mother);
        if (aHasParents !== bHasParents) return aHasParents ? -1 : 1;
        return (parentKey(a) - parentKey(b)) || bornCmp(a, b);
      }).forEach(p => {
        if (seenSib.has(p.id)) return;
        const sibsInRow = p.father || p.mother
          ? row.filter(s => s.father === p.father && s.mother === p.mother)
          : [p, ...getAllBloodSiblings(p.id).filter(s =>
            rowIds.has(s.id) && !s.father && !s.mother
          )];
        sibsInRow.forEach(s => seenSib.add(s.id));
        sibsInRow.sort((a, b) => parentKey(a) - parentKey(b) || bornCmp(a, b));
        sibClusters.push({ id: sibClusters.length, members: sibsInRow });
      });

      let rowHtml = `<section class="gen" aria-label="Generation ${g}"${rowStyle}><div class="gen-label">Gen ${g}</div>`;
      const renderedSet = new Set();
      let posCounter = 0;

      sibClusters.forEach(cluster => {
        const anchor = cluster.members.find(member => !renderedSet.has(member.id));
        if (!anchor) return;
        rowHtml += `<div class="family-unit" data-anchor-id="${anchor.id}">`;
        const isMultiSib = cluster.members.length > 1;
        if (isMultiSib) rowHtml += `<div class="sibling-cluster">`;

        cluster.members.forEach(m => {
          if (renderedSet.has(m.id)) return;

          const unrenderedSpouses = (m.spouses || [])
            .filter(sid => rowIds.has(sid) && !renderedSet.has(sid))
            .map(byId)
            .filter(Boolean);

          if (!unrenderedSpouses.length) {
            renderedSet.add(m.id);
            rowHtml += card(m);
            rowPos[m.id] = posCounter++;
            return;
          }

          if (unrenderedSpouses.length === 1) {
            const sp = unrenderedSpouses[0];
            const spAllUnrendered = (sp.spouses || [])
              .filter(sid => rowIds.has(sid) && !renderedSet.has(sid))
              .map(byId)
              .filter(Boolean);
            if (spAllUnrendered.length > 1) {
              renderedSet.add(sp.id);
              spAllUnrendered.forEach(s => renderedSet.add(s.id));
              rowHtml += renderMarriageUnit(sp, spAllUnrendered, visiblePeople, false);
              rowPos[sp.id] = posCounter++;
              spAllUnrendered.forEach(s => { rowPos[s.id] = posCounter++; });
              return;
            }
          }

          renderedSet.add(m.id);
          unrenderedSpouses.forEach(sp => renderedSet.add(sp.id));

          rowHtml += renderMarriageUnit(m, unrenderedSpouses, visiblePeople, false);

          if (unrenderedSpouses.length === 1) {
            const sp = unrenderedSpouses[0];
            rowPos[m.id] = posCounter++;
            rowPos[sp.id] = posCounter++;
          } else {
            rowPos[unrenderedSpouses[0].id] = posCounter++;
            rowPos[m.id] = posCounter++;
            unrenderedSpouses.slice(1).forEach(sp => {
              rowPos[sp.id] = posCounter++;
            });
          }
        });

        if (isMultiSib) rowHtml += `</div>`;
        rowHtml += `</div>`;
      });

      rowHtml += '</section>';
      treeLayout.insertAdjacentHTML('beforeend', rowHtml);
      const generationElement = treeLayout.lastElementChild;
      generationElement.querySelectorAll('.person').forEach(element => {
        const rect = element.getBoundingClientRect();
        rowPos[element.dataset.id] = rect.left + rect.width / 2;
      });
    });

    const generationElements = Array.from(treeLayout.querySelectorAll(':scope > .gen'));
    const layoutNodes = [];
    const unitByPerson = new Map();
    generationElements.forEach((generationElement, rowIndex) => {
      Array.from(generationElement.querySelectorAll(':scope > .family-unit')).forEach((unit, order) => {
        const node = {
          unit,
          rowIndex,
          order,
          width: unit.getBoundingClientRect().width / scale,
          children: [],
          parent: null,
          requiredWidth: 0,
          left: 0
        };
        layoutNodes.push(node);
        unit.querySelectorAll('.person').forEach(element => unitByPerson.set(element.dataset.id, node));
      });
    });

    layoutNodes.forEach(node => {
      const anchor = byId(node.unit.dataset.anchorId);
      if (!anchor) return;
      const parentNode = [anchor.father, anchor.mother]
        .map(id => id ? unitByPerson.get(id) : undefined)
        .find(candidate => candidate && candidate.rowIndex < node.rowIndex);
      if (parentNode) {
        node.parent = parentNode;
        parentNode.children.push(node);
      }
    });

    const familyGap = 20;
    const measureSubtree = node => {
      node.children.sort((a, b) => a.order - b.order);
      const descendantsWidth = node.children.reduce(
        (total, child) => total + measureSubtree(child) + familyGap,
        node.children.length ? -familyGap : 0
      );
      node.requiredWidth = Math.max(node.width, descendantsWidth);
      return node.requiredWidth;
    };
    const rootsByRow = generationElements.map(() => []);
    layoutNodes.forEach(node => {
      if (!node.parent) rootsByRow[node.rowIndex].push(node);
    });
    layoutNodes.filter(node => !node.parent).forEach(measureSubtree);

    const placeSubtree = (node, start) => {
      node.left = start;
      const childrenWidth = node.children.reduce(
        (total, child) => total + child.requiredWidth + familyGap,
        node.children.length ? -familyGap : 0
      );
      let childLeft = start + (node.requiredWidth - childrenWidth) / 2;
      node.children.forEach(child => {
        placeSubtree(child, childLeft);
        childLeft += child.requiredWidth + familyGap;
      });
    };

    generationElements.forEach((generationElement, rowIndex) => {
      const placed = layoutNodes.filter(node => node.rowIndex === rowIndex && node.parent);
      let cursor = placed.reduce((right, node) => Math.max(right, node.left + node.width + familyGap), 0);
      rootsByRow[rowIndex].sort((a, b) => a.order - b.order).forEach(root => {
        placeSubtree(root, cursor);
        cursor += root.requiredWidth + familyGap;
      });

      const rowNodes = layoutNodes
        .filter(node => node.rowIndex === rowIndex)
        .sort((a, b) => a.left - b.left);
      let previousRight = 0;
      rowNodes.forEach(node => {
        const naturalLeft = previousRight + familyGap;
        node.unit.style.marginLeft = `${Math.max(0, node.left - naturalLeft)}px`;
        node.unit.style.width = `${node.requiredWidth}px`;
        node.unit.style.justifyContent = 'center';
        const siblingCluster = node.unit.querySelector(':scope > .sibling-cluster');
        if (siblingCluster) {
          siblingCluster.style.width = `${node.requiredWidth}px`;
          siblingCluster.style.justifyContent = 'space-around';
        }
        generationElement.appendChild(node.unit);
        previousRight = node.left + node.requiredWidth;
      });
    });

    generationElements.slice(1).forEach(generationElement => {
      const units = Array.from(generationElement.querySelectorAll(':scope > .family-unit'));
      const personById = new Map(
        Array.from($('stage').querySelectorAll('.person'))
          .map(person => [person.dataset.id, person])
      );
      const anchored = units.map(unit => {
        const anchor = byId(unit.dataset.anchorId);
        const parentCenters = anchor
          ? [anchor.father, anchor.mother]
            .map(id => id ? personById.get(id) : null)
            .filter(Boolean)
            .map(person => {
              const rect = person.getBoundingClientRect();
              return rect.left + rect.width / 2;
            })
          : [];
        return {
          unit,
          parentCenter: parentCenters.length
            ? parentCenters.reduce((sum, center) => sum + center, 0) / parentCenters.length
            : null
        };
      }).sort((a, b) => {
        if (a.parentCenter === null) return b.parentCenter === null ? 0 : 1;
        if (b.parentCenter === null) return -1;
        return a.parentCenter - b.parentCenter;
      });
      anchored.forEach(({ unit }) => {
        unit.style.marginLeft = '0';
        generationElement.appendChild(unit);
      });

      const rowGap = (parseFloat(getComputedStyle(generationElement).columnGap) || 0) * scale;
      let previousRight = null;
      anchored.forEach(({ unit, parentCenter }) => {
        const rect = unit.getBoundingClientRect();
        const desiredLeft = parentCenter === null ? rect.left : parentCenter - rect.width / 2;
        const minimumLeft = previousRight === null ? rect.left : previousRight + rowGap;
        unit.style.marginLeft = `${(Math.max(desiredLeft, minimumLeft) - rect.left) / scale}px`;
        previousRight = unit.getBoundingClientRect().right;
      });
    });

    drawLines();
    if (selectedId && byId(selectedId)) {
      openInspector(selectedId);
    }
  }

  function autoFixLayout() {
    if (!people.length) {
      showToast('Add family members before arranging the layout.');
      return;
    }
    cardOffsets = {};
    saveCardOffsets();
    build();
    showToast('Layout reset to the top-down family tree.');
  }

  function drawLines() {
    const stage = $('stage');
    const svg = $('lines');
    if (!svg) return;

    const visiblePeople = getVisiblePeople();
    const visibleIds = new Set(visiblePeople.map(p => p.id));
    const stageBounds = stage.getBoundingClientRect();
    const inv = 1 / scale;
    const panPadding = printViewState ? 0 : CANVAS_PAN_PADDING;
    const origin = {
      left: stageBounds.left + panPadding * scale,
      top: stageBounds.top + panPadding * scale
    };
    svg.style.left = `${panPadding}px`;
    svg.style.top = `${panPadding}px`;

    const toBox = rect => ({
      l: (rect.left - origin.left) * inv,
      r: (rect.right - origin.left) * inv,
      cx: (rect.left + rect.width / 2 - origin.left) * inv,
      top: (rect.top - origin.top) * inv,
      mid: (rect.top + rect.height / 2 - origin.top) * inv,
      bottom: (rect.bottom - origin.top) * inv
    });
    const cardElement = id => stage.querySelector(`.person[data-id="${id}"]`);
    const boxOf = id => {
      const element = cardElement(id);
      return element ? toBox(element.getBoundingClientRect()) : null;
    };
    const familyBoxOf = id => {
      const element = cardElement(id);
      if (!element) return null;
      const family = element.closest('.couple, .multi-spouse-cluster');
      return toBox((family || element).getBoundingClientRect());
    };

    let extent = stage.querySelector('.stage-extent');
    if (!extent) {
      extent = document.createElement('div');
      extent.className = 'stage-extent';
      extent.setAttribute('aria-hidden', 'true');
      stage.appendChild(extent);
    }
    extent.style.left = `${panPadding}px`;
    extent.style.top = `${panPadding}px`;
    const boardBounds = Array.from(stage.querySelectorAll('.gen')).reduce((bounds, element) => {
      const rect = element.getBoundingClientRect();
      bounds.right = Math.max(bounds.right, (rect.right - origin.left) * inv);
      bounds.bottom = Math.max(bounds.bottom, (rect.bottom - origin.top) * inv);
      return bounds;
    }, { right: 0, bottom: 0 });
    const extentPadding = 48;
    const w = Math.max(
      stage.clientWidth - panPadding * 2,
      Math.ceil(boardBounds.right + extentPadding)
    );
    const h = Math.max(
      stage.clientHeight - panPadding * 2,
      Math.ceil(boardBounds.bottom + extentPadding)
    );
    extent.style.width = `${w}px`;
    extent.style.height = `${h}px`;
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const groups = {};
    visiblePeople.forEach(c => {
      if (!c.father && !c.mother) return;
      let a = c.father && visibleIds.has(c.father) ? c.father : '';
      let b = c.mother && visibleIds.has(c.mother) ? c.mother : '';
      // Only auto-infer the other parent if the known parent has exactly ONE spouse
      if (a && !b && byId(a)) {
        const visSpouses = (byId(a).spouses || []).filter(sid => visibleIds.has(sid));
        if (visSpouses.length === 1) b = visSpouses[0];
      }
      if (b && !a && byId(b)) {
        const visSpouses = (byId(b).spouses || []).filter(sid => visibleIds.has(sid));
        if (visSpouses.length === 1) a = visSpouses[0];
      }
      if (!a && !b) return;
      const key = [a, b].sort().join('|');
      (groups[key] = groups[key] || []).push(c);
    });

    let out = '';

    stage.querySelectorAll('.multi-spouse-cluster').forEach(cluster => {
      const pId = cluster.dataset.primary;
      const pBox = boxOf(pId);
      if (!pBox) return;
      const items = cluster.querySelectorAll('.multi-spouse-item');
      items.forEach((item, idx) => {
        const hubEl = item.querySelector('.hub');
        if (!hubEl) return;
        const r = hubEl.getBoundingClientRect();
        const hx = (r.left + r.width / 2 - origin.left) * inv;
        const hy = (r.top - origin.top) * inv;
        const branchY = pBox.bottom + Math.max(12, (hy - pBox.bottom) / 2);
        out += `<path class="${treeLinkClass([pId, hubEl.dataset.a, hubEl.dataset.b])}" d="M ${pBox.cx} ${pBox.bottom} V ${branchY} H ${hx} V ${hy}" stroke="var(--accent)" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
      });
    });

    const connectionPlans = Object.keys(groups).map(key => {
      const [a, b] = key.split('|');
      const parentPeople = [a, b].filter(Boolean).map(byId).filter(Boolean);
      const parents = parentPeople.map(p => familyBoxOf(p.id)).filter(Boolean);
      const childObjs = groups[key];
      const children = childObjs.map(c => ({ id: c.id, box: boxOf(c.id) })).filter(c => c.box);
      if (!parents.length || !children.length) return null;

      const hub = a && b
        ? stage.querySelector(`.hub[data-a="${a}"][data-b="${b}"], .hub[data-a="${b}"][data-b="${a}"]`)
        : null;
      let sourceX = parents.reduce((sum, p) => sum + p.cx, 0) / parents.length;
      let sourceY = Math.max(...parents.map(p => p.bottom));
      if (hub) {
        const rect = hub.getBoundingClientRect();
        sourceX = (rect.left + rect.width / 2 - origin.left) * inv;
      }
      const childXs = children.map(child => child.box.cx);
      return {
        children,
        parentIds: [a, b].filter(Boolean),
        sourceX,
        sourceY,
        sourceGen: Math.min(...parentPeople.map(p => p.gen)),
        minX: Math.min(sourceX, ...childXs),
        maxX: Math.max(sourceX, ...childXs),
        lane: 0
      };
    }).filter(Boolean);

    const lanesByGeneration = new Map();
    connectionPlans
      .slice()
      .sort((a, b) => a.sourceGen - b.sourceGen || a.minX - b.minX)
      .forEach(plan => {
        const lanes = lanesByGeneration.get(plan.sourceGen) || [];
        let lane = lanes.findIndex(intervals =>
          intervals.every(interval => plan.maxX + 24 < interval.minX || plan.minX - 24 > interval.maxX)
        );
        if (lane === -1) {
          lane = lanes.length;
          lanes.push([]);
          lanesByGeneration.set(plan.sourceGen, lanes);
        }
        lanes[lane].push({ minX: plan.minX, maxX: plan.maxX });
        plan.lane = lane;
      });

    connectionPlans.forEach(plan => {
      const { children, parentIds, sourceX, sourceY, lane } = plan;
      const linkStroke = 'stroke="var(--line)" stroke-width="2.1" fill="none" stroke-linecap="round"';
      const railY = sourceY + 20 + lane * 8;
      const groupClass = treeLinkClass(parentIds.concat(children.map(child => child.id)));
      out += `<path class="${groupClass}" d="M ${sourceX} ${sourceY} V ${railY}" ${linkStroke}/>`;
      if (children.length > 1) {
        const xs = children.map(child => child.box.cx);
        out += `<path class="${groupClass}" d="M ${Math.min(sourceX, ...xs)} ${railY} H ${Math.max(sourceX, ...xs)}" ${linkStroke}/>`;
      }
      children.forEach(child => {
        const branchClass = treeLinkClass(parentIds.concat(child.id));
        if (children.length === 1) {
          out += `<path class="${branchClass}" d="M ${sourceX} ${railY} H ${child.box.cx} V ${child.box.top}" ${linkStroke}/>`;
        } else {
          out += `<path class="${branchClass}" d="M ${child.box.cx} ${railY} V ${child.box.top}" ${linkStroke}/>`;
        }
      });
    });

    const drawnSibPairs = new Set();
    visiblePeople.forEach(p => {
      const sibs = getAllBloodSiblings(p.id).filter(s => visibleIds.has(s.id) && s.gen === p.gen);
      sibs.forEach(s => {
        const pairKey = [p.id, s.id].sort().join('|');
        if (drawnSibPairs.has(pairKey)) return;
        drawnSibPairs.add(pairKey);

        const ba = boxOf(p.id);
        const bb = boxOf(s.id);
        if (!ba || !bb) return;

        const sameFather = !!p.father && p.father === s.father;
        const sameMother = !!p.mother && p.mother === s.mother;
        if (sameFather || sameMother) return;
        const left = ba.cx <= bb.cx ? ba : bb;
        const right = left === ba ? bb : ba;
        const arcY = Math.min(left.top, right.top) - 12;
        out += `<path class="${treeLinkClass([p.id, s.id])}" d="M ${left.cx} ${left.top} C ${left.cx} ${arcY} ${right.cx} ${arcY} ${right.cx} ${right.top}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round" stroke-linejoin="round"/>`;
      });
    });

    stage.querySelectorAll('.hub').forEach(hub => {
      const related = hoveredPersonId && [hub.dataset.a, hub.dataset.b].includes(hoveredPersonId);
      hub.classList.toggle('link-highlight', Boolean(related));
      if (hub.previousElementSibling && hub.previousElementSibling.classList.contains('bar')) {
        hub.previousElementSibling.classList.toggle('link-highlight', Boolean(related));
      }
      if (hub.nextElementSibling && hub.nextElementSibling.classList.contains('bar')) {
        hub.nextElementSibling.classList.toggle('link-highlight', Boolean(related));
      }
    });
    svg.innerHTML = out;
  }

  function fillPersonSelects(excludeId) {
    const others = people
      .filter(p => p.id !== excludeId)
      .sort((a, b) => displayName(a).localeCompare(displayName(b)));
    const none = '<option value="">Not known / None</option>';
    const all = others.map(p => `<option value="${p.id}">${esc(displayName(p))}${p.born ? ' (b. ' + esc(p.born) + ')' : ''}</option>`).join('');

    $('pFather').innerHTML = none + all;
    $('pMother').innerHTML = none + all;
    $('pLinkTo').innerHTML = '<option value="">-- choose --</option>' + all;
    $('pOther').innerHTML = none + all;
  }

  function syncLink() {
    const link = $('pLink').value;
    const target = $('pLinkTo').value;
    const other = $('pOther').value;
    let father = '', mother = '';
    if (link === 'son' || link === 'daughter') {
      const t = target && byId(target);
      if (t && t.gender === 'Female') mother = target; else if (target) father = target;
      if (other && other !== target) { if (father) mother = other; else father = other; }
    } else if (link === 'brother' || link === 'sister') {
      const t = target && byId(target);
      if (t) { father = t.father || ''; mother = t.mother || ''; }
    }
    $('pFather').value = father;
    $('pMother').value = mother;
  }

  function updateOtherParentDropdown() {
    const targetId = $('pLinkTo').value;
    const t = targetId && byId(targetId);
    const others = people.filter(p => p.id !== targetId).sort((a, b) => displayName(a).localeCompare(displayName(b)));
    const spouses = t ? getSpousesOf(t) : [];
    let html = '<option value="">Not known</option>';
    if (spouses.length) {
      html += `<optgroup label="Spouse(s) of ${esc(displayName(t))}">` +
        spouses.map(s => `<option value="${s.id}">${esc(displayName(s))}</option>`).join('') +
        `</optgroup>`;
    }
    const rest = others.filter(o => !spouses.some(s => s.id === o.id));
    if (rest.length) {
      html += `<optgroup label="Other members">` +
        rest.map(o => `<option value="${o.id}">${esc(displayName(o))}</option>`).join('') +
        `</optgroup>`;
    }
    $('pOther').innerHTML = html;
    if (spouses.length === 1) {
      $('pOther').value = spouses[0].id;
    }
  }

  function updateLinkOptions(gender) {
    const select = $('pLink');
    const selectedGender = gender || document.querySelector('input[name="pGender"]:checked')?.value || '';
    Array.from(select.options).forEach(option => {
      option.hidden = Boolean(selectedGender && option.dataset.gender && option.dataset.gender !== selectedGender);
    });

    const selectedOption = select.options[select.selectedIndex];
    if (selectedOption && selectedOption.hidden) {
      select.value = 'none';
      $('pLinkTo').value = '';
      $('pOther').value = '';
    }
  }

  function updateLinkUI() {
    const link = $('pLink').value;
    $('pLinkWrap').hidden = link === 'none';
    $('pOtherWrap').hidden = !(link === 'son' || link === 'daughter');
    if (link === 'son' || link === 'husband' || link === 'brother' || link === 'father') setGender('Male');
    if (link === 'daughter' || link === 'wife' || link === 'sister' || link === 'mother') setGender('Female');
    if (link === 'son' || link === 'daughter') updateOtherParentDropdown();
    syncLink();
  }

  function setGender(val) {
    document.querySelectorAll('input[name="pGender"]').forEach(r => {
      r.checked = (r.value === val);
    });
    document.querySelectorAll('#genderSeg label.opt').forEach(lbl => {
      lbl.classList.toggle('selected', lbl.dataset.val === val);
    });
    updateLinkOptions(val);
  }

  function renderEditRelationPills() {
    const availableSpouses = people
      .filter(p => p.id !== editingId && !editTempSpouses.includes(p.id))
      .sort((a, b) => displayName(a).localeCompare(displayName(b)));

    $('editSpousePills').innerHTML = editTempSpouses.length
      ? editTempSpouses.map(id => {
          const sp = byId(id);
          return sp ? `<span class="rel-pill">${esc(displayName(sp))}<span class="unlink-x" data-rm-edit-spouse="${id}">&times;</span></span>` : '';
        }).join('')
      : '<span style="font-size:12px;color:var(--muted);">No spouses linked</span>';

    $('editAddSpouseSel').innerHTML = '<option value="">-- select spouse --</option>' +
      availableSpouses.map(p => `<option value="${p.id}">${esc(displayName(p))}</option>`).join('');

    const availableSibs = people
      .filter(p => p.id !== editingId && !editTempSibs.includes(p.id))
      .sort((a, b) => displayName(a).localeCompare(displayName(b)));

    $('editSibPills').innerHTML = editTempSibs.length
      ? editTempSibs.map(id => {
          const sb = byId(id);
          return sb ? `<span class="rel-pill">${esc(displayName(sb))}<span class="unlink-x" data-rm-edit-sib="${id}">&times;</span></span>` : '';
        }).join('')
      : '<span style="font-size:12px;color:var(--muted);">No manual sibling links</span>';

    $('editAddSibSel').innerHTML = '<option value="">-- select sibling --</option>' +
      availableSibs.map(p => `<option value="${p.id}">${esc(displayName(p))}</option>`).join('');
  }

  function openPerson(id, preset) {
    editingId = id || null;
    const existing = id ? byId(id) : null;
    const pre = preset || {};

    $('pTitle').textContent = existing ? 'Edit person & relations' : 'Add a person';
    $('pName').value = (existing && existing.name) || '';
    $('pSurname').value = (existing && existing.surname) || pre.surname || '';
    $('pBorn').value = (existing && existing.born) || '';
    $('pDied').value = (existing && existing.died) || '';
    $('pPlace').value = (existing && existing.place) || pre.place || '';
    $('pProfession').value = (existing && existing.profession) || '';
    $('pNotes').value = (existing && existing.notes) || '';
    $('pErr').textContent = '';

    setGender((existing && existing.gender) || pre.gender || '');
    fillPersonSelects(id);

    if (existing) {
      $('newPersonLinkSection').hidden = true;
      $('editRelationsSection').hidden = false;
      $('pFather').value = existing.father || '';
      $('pMother').value = existing.mother || '';
      editTempSpouses = [...(existing.spouses || [])];
      editTempSibs = [...(existing.sibs || [])];
      renderEditRelationPills();
    } else {
      $('newPersonLinkSection').hidden = false;
      $('editRelationsSection').hidden = true;
      let link = pre.link || 'none';
      let target = pre.target || '';
      let other = pre.other || '';

      if (pre.father || pre.mother) {
        link = pre.gender === 'Female' ? 'daughter' : 'son';
        target = pre.father || pre.mother;
        other = pre.father && pre.mother ? (pre.father === target ? pre.mother : pre.father) : '';
      }

      $('pLink').value = link;
      $('pLinkTo').value = target;
      updateLinkOptions();
      const selectedLink = $('pLink').value;
      $('pLinkWrap').hidden = selectedLink === 'none';
      $('pOtherWrap').hidden = !(selectedLink === 'son' || selectedLink === 'daughter');
      if (selectedLink === 'son' || selectedLink === 'daughter') {
        updateOtherParentDropdown();
        if (other) $('pOther').value = other;
      }
      syncLink();
    }

    $('pDelete').hidden = !existing;
    $('personOverlay').classList.add('open');
    $('pName').focus();
  }

  function closePerson() {
    $('personOverlay').classList.remove('open');
    editingId = null;
  }

  $('pLink').addEventListener('change', updateLinkUI);
  $('pLinkTo').addEventListener('change', () => {
    if ($('pLink').value === 'son' || $('pLink').value === 'daughter') updateOtherParentDropdown();
    syncLink();
  });
  $('pOther').addEventListener('change', syncLink);

  $('editAddSpouseBtn').addEventListener('click', () => {
    const val = $('editAddSpouseSel').value;
    if (val && !editTempSpouses.includes(val)) {
      editTempSpouses.push(val);
      renderEditRelationPills();
    }
  });
  $('editSpousePills').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm-edit-spouse]');
    if (rm) {
      editTempSpouses = editTempSpouses.filter(id => id !== rm.dataset.rmEditSpouse);
      renderEditRelationPills();
    }
  });

  $('editAddSibBtn').addEventListener('click', () => {
    const val = $('editAddSibSel').value;
    if (val && !editTempSibs.includes(val)) {
      editTempSibs.push(val);
      renderEditRelationPills();
    }
  });
  $('editSibPills').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm-edit-sib]');
    if (rm) {
      editTempSibs = editTempSibs.filter(id => id !== rm.dataset.rmEditSib);
      renderEditRelationPills();
    }
  });

  $('personForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('pName').value.trim();
    if (!name) {
      $('pErr').textContent = 'Please enter a full name.';
      $('pName').focus();
      return;
    }

    const born = $('pBorn').value.trim();
    const died = $('pDied').value.trim();
    if (born && died && Number(died) < Number(born)) {
      $('pErr').textContent = 'Passed away year cannot be earlier than birth year.';
      return;
    }

    const isEdit = Boolean(editingId);
    const linkNow = $('pLink').value;
    const linkTarget = $('pLinkTo').value;

    if (!isEdit) {
      if (linkNow !== 'none' && !linkTarget) {
        $('pErr').textContent = 'Please choose the person from the list.';
        return;
      }
      if (linkTarget && (linkNow === 'son' || linkNow === 'daughter')) {
        const tp = byId(linkTarget);
        if (tp && !tp.gender) {
          $('pErr').textContent = `Please set ${tp.name}'s gender first (Edit them once), so we know whether this is a father or mother.`;
          return;
        }
      }
    }

    const father = $('pFather').value;
    const mother = $('pMother').value;

    if (father && father === mother) {
      $('pErr').textContent = 'Father and mother cannot be the same person.';
      return;
    }

    const genderInput = document.querySelector('input[name="pGender"]:checked');
    const payload = {
      name,
      surname: $('pSurname').value.trim(),
      gender: genderInput ? genderInput.value : '',
      born,
      died,
      father,
      mother,
      place: $('pPlace').value.trim(),
      profession: $('pProfession').value.trim(),
      notes: $('pNotes').value.trim()
    };

    let targetId = editingId;
    if (isEdit) {
      const person = byId(targetId);
      const prevSpouses = [...(person.spouses || [])];
      const prevSibs = [...(person.sibs || [])];
      Object.assign(person, payload);

      // Sync edited spouses (supports multiple!)
      prevSpouses.forEach(sid => {
        if (!editTempSpouses.includes(sid)) unlinkSpouses(targetId, sid);
      });
      editTempSpouses.forEach(sid => {
        if (sid !== father && sid !== mother) linkSpouses(targetId, sid);
      });

      // Sync edited siblings
      prevSibs.forEach(sid => {
        if (!editTempSibs.includes(sid)) unlinkSiblings(targetId, sid);
      });
      editTempSibs.forEach(sid => {
        if (sid !== father && sid !== mother) linkSiblings(targetId, sid);
      });
    } else {
      targetId = uid();
      people.push(normalizeRecord({ id: targetId, ...payload }));

      if ((linkNow === 'husband' || linkNow === 'wife') && linkTarget && linkTarget !== targetId) {
        linkSpouses(targetId, linkTarget);
      }

      if ((linkNow === 'father' || linkNow === 'mother') && linkTarget && linkTarget !== targetId) {
        const child = byId(linkTarget);
        if (child) {
          if (linkNow === 'father') child.father = targetId;
          if (linkNow === 'mother') child.mother = targetId;
        }
      }

      if ((linkNow === 'brother' || linkNow === 'sister') && linkTarget && linkTarget !== targetId) {
        linkSiblings(targetId, linkTarget);
      }
    }

    fixGenerations();
    saveData();
    closePerson();
    selectedId = targetId;
    build();
    showToast(isEdit ? 'Updated family member' : 'Added to family tree');
  });

  $('pCancel').addEventListener('click', closePerson);
  $('personOverlay').addEventListener('click', e => {
    if (e.target.id === 'personOverlay') closePerson();
  });

  document.querySelectorAll('input[name="pGender"]').forEach(radio => {
    radio.addEventListener('change', () => {
      setGender(radio.value);
      if (!$('newPersonLinkSection').hidden) updateLinkUI();
    });
  });

  $('pDelete').addEventListener('click', () => {
    const p = byId(editingId);
    if (!p || !confirm(`Remove ${displayName(p)} from the family tree?`)) return;
    people = people.filter(x => x.id !== p.id);
    people.forEach(x => {
      if (x.father === p.id) x.father = '';
      if (x.mother === p.id) x.mother = '';
      x.spouses = (x.spouses || []).filter(id => id !== p.id);
      x.sibs = (x.sibs || []).filter(id => id !== p.id);
    });
    if (focusPersonId === p.id) focusPersonId = null;
    if (searchedPersonId === p.id) clearMemberSearch();
    if (perspectiveId === p.id) perspectiveId = '';
    if (selectedId === p.id) closeInspector();
    fixGenerations();
    saveData();
    closePerson();
    build();
    showToast('Removed from tree');
  });

  $('addBtn').addEventListener('click', () => openPerson());

  $('inspCloseBtn').addEventListener('click', closeInspector);
  $('inspEditBtn').addEventListener('click', () => {
    if (selectedId) openPerson(selectedId);
  });
  $('inspPerspBtn').addEventListener('click', () => {
    if (!selectedId) return;
    perspectiveId = perspectiveId === selectedId ? '' : selectedId;
    build();
  });
  $('inspSpousesList').addEventListener('click', e => {
    const unl = e.target.closest('[data-unlink-spouse]');
    if (unl && selectedId) {
      e.stopPropagation();
      unlinkSpouses(selectedId, unl.dataset.unlinkSpouse);
      fixGenerations();
      saveData();
      build();
      showToast('Spouse unlinked');
      return;
    }
    const pill = e.target.closest('[data-jump-id]');
    if (pill) openInspector(pill.dataset.jumpId);
  });

  $('inspSibsList').addEventListener('click', e => {
    const unl = e.target.closest('[data-unlink-sib]');
    if (unl && selectedId) {
      e.stopPropagation();
      unlinkSiblings(selectedId, unl.dataset.unlinkSib);
      fixGenerations();
      saveData();
      build();
      showToast('Sibling link removed');
      return;
    }
    const pill = e.target.closest('[data-jump-id]');
    if (pill) openInspector(pill.dataset.jumpId);
  });

  // Connect selected person directly to an already-existing person in the tree!
  $('linkExistingBtn').addEventListener('click', () => {
    const me = byId(selectedId);
    const targetId = $('linkExistingTarget').value;
    const target = byId(targetId);
    const relType = $('linkExistingType').value;
    if (!me || !target || me.id === target.id) return;

    if (relType === 'sibling') {
      linkSiblings(me.id, target.id);
    } else if (relType === 'spouse') {
      linkSpouses(me.id, target.id);
    } else if (relType === 'father') {
      target.father = me.id;
    } else if (relType === 'mother') {
      target.mother = me.id;
    } else if (relType === 'child') {
      if (target.gender === 'Female') me.mother = target.id;
      else me.father = target.id;
    }

    fixGenerations();
    saveData();
    build();
    showToast(`Linked ${displayName(me)} & ${displayName(target)}`);
  });

  $('qAddParent').addEventListener('click', () => {
    const p = byId(selectedId);
    if (!p) return;
    const link = !p.father ? 'father' : 'mother';
    openPerson(null, { link, target: p.id, surname: p.surname, place: p.place });
  });
  $('qAddSpouse').addEventListener('click', () => {
    const p = byId(selectedId);
    if (!p) return;
    const link = p.gender === 'Male' ? 'wife' : 'husband';
    openPerson(null, { link, target: p.id });
  });
  $('qAddSibling').addEventListener('click', () => {
    const p = byId(selectedId);
    if (!p) return;
    openPerson(null, { link: 'brother', target: p.id, surname: p.surname, place: p.place });
  });
  $('qAddChild').addEventListener('click', () => {
    const p = byId(selectedId);
    if (!p) return;
    openPerson(null, { link: 'son', target: p.id, surname: p.surname, place: p.place });
  });

  function openCouple(a, b) {
    coupleCtx = { a, b };
    const pa = byId(a);
    const pb = byId(b);
    if (!pa || !pb) return;
    const m = getMarriageInfo(a, b);
    $('cSub').textContent = `${displayName(pa)}  &  ${displayName(pb)}`;

    const rel = analyzeKinship(a, b);
    if (rel) {
      $('cKinshipSummary').innerHTML = `
        <div class="rel-kn-title" style="font-size:15px;">ಸಂಬಂಧ: ${esc(rel.kn)}</div>
        <div class="rel-en-sub" style="margin-bottom:0;">${esc(rel.en)}</div>
      `;
    }

    $('cDate').value = m.date || '';
    $('cPlace').value = m.place || '';
    $('cNotes').value = m.notes || '';
    const kids = childrenOfCouple(a, b);
    $('cKids').innerHTML = kids.length
      ? kids.map(k => `<div>${esc(displayName(k))}${k.born ? ' (b. ' + esc(k.born) + ')' : ''}</div>`).join('')
      : '<div style="border:none;color:var(--muted)">No children linked to this couple yet.</div>';
    $('coupleOverlay').classList.add('open');
  }

  function closeCouple() {
    $('coupleOverlay').classList.remove('open');
    coupleCtx = null;
  }

  $('cCancel').addEventListener('click', closeCouple);
  $('coupleOverlay').addEventListener('click', e => {
    if (e.target.id === 'coupleOverlay') closeCouple();
  });

  $('cSave').addEventListener('click', () => {
    if (!coupleCtx) return;
    const { a, b } = coupleCtx;
    const info = {
      date: $('cDate').value.trim(),
      place: $('cPlace').value.trim(),
      notes: $('cNotes').value.trim()
    };
    const pa = byId(a);
    const pb = byId(b);
    if (pa) { pa.marriages = pa.marriages || {}; pa.marriages[b] = info; }
    if (pb) { pb.marriages = pb.marriages || {}; pb.marriages[a] = info; }
    saveData();
    closeCouple();
    build();
    showToast('Marriage details saved');
  });

  $('cAddChild').addEventListener('click', () => {
    if (!coupleCtx) return;
    const { a, b } = coupleCtx;
    const pa = byId(a);
    const father = pa && pa.gender === 'Male' ? a : b;
    const mother = father === a ? b : a;
    closeCouple();
    openPerson(null, { father, mother });
  });

  function renderRelationCheck() {
    const out = $('relOutput');
    const idA = $('relPersonA').value;
    const idB = $('relPersonB').value;
    if (!idA || !idB) {
      out.innerHTML = `<div class="rel-result-card" style="color:var(--muted);font-size:13px;">Add at least two family members to check their Kannada relationship.</div>`;
      return;
    }
    const a = byId(idA);
    const b = byId(idB);
    const rel = analyzeKinship(idA, idB);
    if (!a || !b || !rel) return;

    out.innerHTML = `
      <div class="rel-result-card">
        <div style="font-size:12px;color:var(--muted);margin-bottom:4px;">
          <strong>${esc(displayName(a))}</strong> ಅವರಿಗೆ <strong>${esc(displayName(b))}</strong> ಏನಾಗಬೇಕು:
        </div>
        <div class="rel-kn-title">${esc(rel.kn)}</div>
        <div class="rel-en-sub">${esc(rel.en)}</div>
        <div class="rel-path"><strong>ವಂಶಾವಳಿ ಮಾರ್ಗ (Lineage):</strong> ${esc(rel.pathText)}</div>
      </div>
    `;
  }

  function openRelationModal() {
    const sorted = people.slice().sort((a, b) => displayName(a).localeCompare(displayName(b)));
    const opts = sorted.map(p => `<option value="${p.id}">${esc(displayName(p))}${p.born ? ' (b. ' + esc(p.born) + ')' : ''}</option>`).join('');
    $('relPersonA').innerHTML = opts;
    $('relPersonB').innerHTML = opts;
    if (sorted.length >= 2) {
      $('relPersonA').value = sorted[0].id;
      $('relPersonB').value = sorted[1].id;
    }
    renderRelationCheck();
    $('relOverlay').classList.add('open');
  }

  $('relCheckBtn').addEventListener('click', openRelationModal);
  $('guideBtn').addEventListener('click', () => $('guideOverlay').classList.add('open'));
  $('guideCloseBtn').addEventListener('click', () => $('guideOverlay').classList.remove('open'));
  $('guideOverlay').addEventListener('click', e => { if (e.target.id === 'guideOverlay') $('guideOverlay').classList.remove('open'); });
  $('relCloseBtn').addEventListener('click', () => $('relOverlay').classList.remove('open'));
  $('relOverlay').addEventListener('click', e => {
    if (e.target.id === 'relOverlay') $('relOverlay').classList.remove('open');
  });
  $('relPersonA').addEventListener('change', renderRelationCheck);
  $('relPersonB').addEventListener('change', renderRelationCheck);
  $('relSwapBtn').addEventListener('click', () => {
    const tmp = $('relPersonA').value;
    $('relPersonA').value = $('relPersonB').value;
    $('relPersonB').value = tmp;
    renderRelationCheck();
  });

  function exportJSON() {
    const payload = {
      app: 'family_tree',
      version: 3,
      exportedAt: new Date().toISOString(),
      people,
      layout: { cards: cardOffsets }
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const boardName = SAMPLE_MODE ? 'sample' : (boards.find(board => board.id === activeBoardId) || {}).name || 'family';
    const safeBoardName = boardName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family';
    a.download = `family-tree-${safeBoardName}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('JSON backup downloaded');
  }

  function openSampleTree() {
    const sampleUrl = new URL(window.location.href);
    sampleUrl.searchParams.set('sample', '1');
    if (!window.open(sampleUrl.toString(), '_blank')) {
      showToast('Allow pop-ups to open the sample tree in a new tab.');
    }
  }

  function loadSampleData() {
  if (!SAMPLE_MODE) {
    openSampleTree();
    return;
  }
  if (people.length && !confirm('Replace the current sample tree with the Dasharatha (Ramayana) sample?')) return;
  people = [
    normalizeRecord({
      id: 's_dasharatha', name: 'ದಶರಥ (Dasharatha)', surname: 'ಇಕ್ಷ್ವಾಕು', gender: 'Male', born: 'Treta Yuga', died: '',
      spouses: ['s_kaushalya', 's_sumitra', 's_kaikeyi'], place: 'ಅಯೋಧ್ಯೆ (Ayodhya)', profession: 'ಚಕ್ರವರ್ತಿ (King of Kosala)', notes: 'ಸೂರ್ಯವಂಶದ ಅಯೋಧ್ಯೆಯ ರಾಜ',
      marriages: {
        s_kaushalya: { date: '', place: 'ಅಯೋಧ್ಯೆ', notes: 'ಹಿರಿಯ ರಾಣಿ (First queen)' },
        s_sumitra: { date: '', place: 'ಅಯೋಧ್ಯೆ', notes: 'ಎರಡನೇ ರಾಣಿ (Second queen)' },
        s_kaikeyi: { date: '', place: 'ಕೇಕಯ / ಅಯೋಧ್ಯೆ', notes: 'ಮೂರನೇ ರಾಣಿ (Third queen)' }
      }
    }),
    normalizeRecord({
      id: 's_kaushalya', name: 'ಕೌಸಲ್ಯಾ (Kaushalya)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_dasharatha'], place: 'ಅಯೋಧ್ಯೆ', notes: 'ದಶರಥರ ಹಿರಿಯ ಪತ್ನಿ, ರಾಮನ ತಾಯಿ'
    }),
    normalizeRecord({
      id: 's_sumitra', name: 'ಸುಮಿತ್ರಾ (Sumitra)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_dasharatha'], place: 'ಅಯೋಧ್ಯೆ', notes: 'ದಶರಥರ ಎರಡನೇ ಪತ್ನಿ, ಲಕ್ಷ್ಮಣ ಹಾಗೂ ಶತ್ರುಘ್ನರ ತಾಯಿ'
    }),
    normalizeRecord({
      id: 's_kaikeyi', name: 'ಕೈಕೇಯೀ (Kaikeyi)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_dasharatha'], place: 'ಕೇಕಯ ದೇಶ', notes: 'ದಶರಥರ ಮೂರನೇ ಪತ್ನಿ, ಭರತನ ತಾಯಿ'
    }),
    normalizeRecord({
      id: 's_shanta', name: 'ಶಾಂತಾ (Shanta)', gender: 'Female', born: 'Treta Yuga',
      father: 's_dasharatha', mother: 's_kaushalya', spouses: ['s_rishyashringa'], place: 'ಅಂಗ ದೇಶ',
      marriages: { s_rishyashringa: { date: '', place: 'ಅಂಗ ದೇಶ', notes: 'ಋಷ್ಯಶೃಂಗ ಮಹರ್ಷಿಗಳೊಂದಿಗೆ ವಿವಾಹ' } },
      notes: 'ದಶರಥ ಹಾಗೂ ಕೌಸಲ್ಯೆಯರ ಪುತ್ರಿ'
    }),
    normalizeRecord({
      id: 's_rishyashringa', name: 'ಋಷ್ಯಶೃಂಗ (Rishyashringa)', gender: 'Male', born: 'Treta Yuga',
      spouses: ['s_shanta'], place: 'ಅಂಗ ದೇಶ', notes: 'ಶಾಂತಾ ಅವರ ಪತಿ'
    }),
    normalizeRecord({
      id: 's_rama', name: 'ರಾಮ (Rama)', surname: 'ಇಕ್ಷ್ವಾಕು', gender: 'Male', born: 'Treta Yuga',
      father: 's_dasharatha', mother: 's_kaushalya', spouses: ['s_sita'], place: 'ಅಯೋಧ್ಯೆ',
      marriages: { s_sita: { date: '', place: 'ಮಿಥಿಲಾ', notes: 'ಜನಕ ಮಹಾರಾಜರ ಪುತ್ರಿ ಸೀತೆಯೊಂದಿಗೆ ವಿವಾಹ' } },
      notes: 'ದಶರಥ ಹಾಗೂ ಕೌಸಲ್ಯೆಯರ ಹಿರಿಯ ಪುತ್ರ'
    }),
    normalizeRecord({
      id: 's_sita', name: 'ಸೀತಾ (Sita)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_rama'], place: 'ಮಿಥಿಲಾ / ಅಯೋಧ್ಯೆ', notes: 'ರಾಮನ ಪತ್ನಿ'
    }),
    normalizeRecord({
      id: 's_bharata', name: 'ಭರತ (Bharata)', surname: 'ಇಕ್ಷ್ವಾಕು', gender: 'Male', born: 'Treta Yuga',
      father: 's_dasharatha', mother: 's_kaikeyi', spouses: ['s_mandavi'], place: 'ಅಯೋಧ್ಯೆ',
      marriages: { s_mandavi: { date: '', place: 'ಮಿಥಿಲಾ', notes: 'ಮಾಂಡವಿಯೊಂದಿಗೆ ವಿವಾಹ' } },
      notes: 'ದಶರಥ ಹಾಗೂ ಕೈಕೇಯಿಯರ ಪುತ್ರ'
    }),
    normalizeRecord({
      id: 's_mandavi', name: 'ಮಾಂಡವಿ (Mandavi)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_bharata'], place: 'ಮಿಥಿಲಾ', notes: 'ಭರತನ ಪತ್ನಿ'
    }),
    normalizeRecord({
      id: 's_lakshmana', name: 'ಲಕ್ಷ್ಮಣ (Lakshmana)', surname: 'ಇಕ್ಷ್ವಾಕು', gender: 'Male', born: 'Treta Yuga',
      father: 's_dasharatha', mother: 's_sumitra', spouses: ['s_urmila'], place: 'ಅಯೋಧ್ಯೆ',
      marriages: { s_urmila: { date: '', place: 'ಮಿಥಿಲಾ', notes: 'ಊರ್ಮಿಳೆಯೊಂದಿಗೆ ವಿವಾಹ' } },
      notes: 'ದಶರಥ ಹಾಗೂ ಸುಮಿತ್ರೆಯರ ಪುತ್ರ'
    }),
    normalizeRecord({
      id: 's_urmila', name: 'ಊರ್ಮಿಳಾ (Urmila)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_lakshmana'], place: 'ಮಿಥಿಲಾ', notes: 'ಲಕ್ಷ್ಮಣನ ಪತ್ನಿ'
    }),
    normalizeRecord({
      id: 's_shatrughna', name: 'ಶತ್ರುಘ್ನ (Shatrughna)', surname: 'ಇಕ್ಷ್ವಾಕು', gender: 'Male', born: 'Treta Yuga',
      father: 's_dasharatha', mother: 's_sumitra', spouses: ['s_shrutakirti'], place: 'ಅಯೋಧ್ಯೆ',
      marriages: { s_shrutakirti: { date: '', place: 'ಮಿಥಿಲಾ', notes: 'ಶ್ರುತಕೀರ್ತಿಯೊಂದಿಗೆ ವಿವಾಹ' } },
      notes: 'ದಶರಥ ಹಾಗೂ ಸುಮಿತ್ರೆಯರ ಕಿರಿಯ ಪುತ್ರ'
    }),
    normalizeRecord({
      id: 's_shrutakirti', name: 'ಶ್ರುತಕೀರ್ತಿ (Shrutakirti)', gender: 'Female', born: 'Treta Yuga',
      spouses: ['s_shatrughna'], place: 'ಮಿಥಿಲಾ', notes: 'ಶತ್ರುಘ್ನನ ಪತ್ನಿ'
    }),
    normalizeRecord({
      id: 's_lava', name: 'ಲವ (Lava)', surname: 'ಇಕ್ಷ್ವಾಕು', gender: 'Male', born: 'Treta Yuga',
      father: 's_rama', mother: 's_sita', place: 'ವಾಲ್ಮೀಕಿ ಆಶ್ರಮ',
      notes: 'ರಾಮ ಹಾಗೂ ಸೀತೆಯರ ಪುತ್ರ'
    })
  ];
  cardOffsets = {};
  saveCardOffsets();
  focusPersonId = null;
  clearMemberSearch();
  perspectiveId = 's_rama';
  fixGenerations();
  saveData();
  $('dataOverlay').classList.remove('open');
  build();
  showToast('Dasharatha sample tree loaded');
}

  $('dataBtn').addEventListener('click', () => $('dataOverlay').classList.add('open'));
  $('dataCloseBtn').addEventListener('click', () => $('dataOverlay').classList.remove('open'));
  $('dataOverlay').addEventListener('click', e => {
    if (e.target.id === 'dataOverlay') $('dataOverlay').classList.remove('open');
  });

  $('exportJsonBtn').addEventListener('click', exportJSON);
  $('loadSampleBtn').textContent = SAMPLE_MODE ? 'Reload Sample Tree' : 'Open Sample Tree in New Tab';
  $('loadSampleBtn').addEventListener('click', SAMPLE_MODE ? loadSampleData : openSampleTree);

  $('boardTabs').addEventListener('click', e => {
    const tab = e.target.closest('[data-board-id]');
    if (tab) switchBoard(tab.dataset.boardId);
  });
  $('addBoardBtn').addEventListener('click', addBoard);
  $('renameBoardBtn').addEventListener('click', () => openBoardNameDialog('rename'));
  $('deleteBoardBtn').addEventListener('click', deleteBoard);
  $('boardNameForm').addEventListener('submit', e => {
    e.preventDefault();
    saveBoardName();
  });
  $('boardNameCancel').addEventListener('click', () => $('boardNameOverlay').classList.remove('open'));
  $('boardNameOverlay').addEventListener('click', e => {
    if (e.target.id === 'boardNameOverlay') $('boardNameOverlay').classList.remove('open');
  });
  $('boardDeleteCancel').addEventListener('click', () => {
    boardPendingDeleteId = '';
    $('boardDeleteOverlay').classList.remove('open');
  });
  $('boardDeleteConfirm').addEventListener('click', confirmDeleteBoard);
  $('boardDeleteOverlay').addEventListener('click', e => {
    if (e.target.id === 'boardDeleteOverlay') {
      boardPendingDeleteId = '';
      $('boardDeleteOverlay').classList.remove('open');
    }
  });
  $('boardTabs').addEventListener('dblclick', e => {
    if (e.target.closest('[data-board-id]')) openBoardNameDialog('rename');
  });

  $('importJsonInput').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const parsed = JSON.parse(evt.target.result);
        const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.people) ? parsed.people : null);
        if (!list) {
          alert('Invalid backup JSON file.');
          return;
        }
        people = list.map(normalizeRecord).filter(p => p.name);
        const validIds = new Set(people.map(person => person.id));
        cardOffsets = normalizeCardOffsets(!Array.isArray(parsed) && parsed && parsed.layout && parsed.layout.cards);
        Object.keys(cardOffsets).forEach(id => {
          if (!validIds.has(id)) delete cardOffsets[id];
        });
        focusPersonId = null;
        clearMemberSearch();
        perspectiveId = '';
        closeInspector();
        fixGenerations();
        saveData();
        saveCardOffsets();
        $('dataOverlay').classList.remove('open');
        build();
        showToast(`Restored ${people.length} family members`);
      } catch (err) {
        alert('Could not read the JSON backup file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  $('clearAllBtn').addEventListener('click', () => {
    if (!people.length) return;
    if (!confirm('Delete every person and relationship on this page? Other pages will not be affected. Export JSON first if you want a backup.')) return;
    people = [];
    cardOffsets = {};
    focusPersonId = null;
    clearMemberSearch();
    perspectiveId = '';
    closeInspector();
    saveData();
    saveCardOffsets();
    $('dataOverlay').classList.remove('open');
    build();
    showToast('All family tree data cleared');
  });

  $('searchInput').addEventListener('input', e => {
    searchQuery = e.target.value.trim();
    searchedPersonId = null;
    focusPersonId = null;
    $('clearSearchBtn').hidden = !searchQuery;
    renderSearchResults();
    build();
  });

  $('searchInput').addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      $('searchResults').hidden = true;
      $('searchInput').setAttribute('aria-expanded', 'false');
    } else if (e.key === 'ArrowDown' && !$('searchResults').hidden) {
      const firstResult = $('searchResults').querySelector('[data-search-id]');
      if (firstResult) {
        e.preventDefault();
        firstResult.focus();
      }
    } else if (e.key === 'Enter' && !$('searchResults').hidden) {
      const firstResult = $('searchResults').querySelector('[data-search-id]');
      if (firstResult) {
        e.preventDefault();
        selectSearchResult(firstResult.dataset.searchId);
      }
    }
  });

  $('searchResults').addEventListener('click', e => {
    const result = e.target.closest('[data-search-id]');
    if (result) selectSearchResult(result.dataset.searchId);
  });

  $('searchResults').addEventListener('keydown', e => {
    const options = Array.from($('searchResults').querySelectorAll('[data-search-id]'));
    const currentIndex = options.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      $('searchResults').hidden = true;
      $('searchInput').setAttribute('aria-expanded', 'false');
      $('searchInput').focus();
    } else if (e.key === 'ArrowDown' && currentIndex < options.length - 1) {
      e.preventDefault();
      options[currentIndex + 1].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentIndex <= 0) $('searchInput').focus();
      else options[currentIndex - 1].focus();
    }
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.search-box')) {
      $('searchResults').hidden = true;
      $('searchInput').setAttribute('aria-expanded', 'false');
    }
  });

  $('clearSearchBtn').addEventListener('click', () => {
    clearMemberSearch();
    focusPersonId = null;
    build();
  });

  $('perspectiveSelect').addEventListener('change', e => {
    perspectiveId = e.target.value;
    build();
  });

  $('zoomInBtn').addEventListener('click', () => setZoom(scale + 0.1));
  $('zoomOutBtn').addEventListener('click', () => setZoom(scale - 0.1));
  $('zoomResetBtn').addEventListener('click', () => setZoom(1));
  $('themeSelect').addEventListener('change', e => applyThemePreference(e.target.value, true));
  $('resetLayoutBtn').addEventListener('click', autoFixLayout);
  $('printBtn').addEventListener('click', () => {
    if (!people.length) {
      showToast('Add family members before printing the tree.');
      return;
    }
    window.print();
  });
  $('clearFocusBtn').addEventListener('click', () => {
    focusPersonId = null;
    build();
  });
  $('clearPerspectiveBtn').addEventListener('click', () => {
    perspectiveId = '';
    build();
  });

  $('stage').addEventListener('pointerdown', e => {
    const cardEl = e.target.closest('.person');
    const dragHandle = e.target.closest('.drag-handle');
    if (!cardEl || !dragHandle || e.button !== 0) return;
    if (e.target.closest('button') && !dragHandle) return;

    const personId = cardEl.dataset.id;
    const offset = cardOffsets[personId] || { x: 0, y: 0 };
    const unitElement = cardEl.closest('.couple, .multi-spouse-cluster');
    const collisionState = getCardCollisionState(cardEl, unitElement);
    const memberIds = collisionState.members.map(member => member.element.dataset.id);
    activeCardDrag = {
      card: cardEl,
      unitElement,
      memberIds,
      moveLimits: getOffsetMoveLimits(memberIds, collisionState, unitElement),
      personId,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
      collisionState,
      startScrollLeft: $('wrap').scrollLeft,
      startScrollTop: $('wrap').scrollTop,
      moved: false,
      acceptedDx: 0,
      acceptedDy: 0,
      drawFrame: 0
    };
    cardEl.setPointerCapture(e.pointerId);
  });

  $('stage').addEventListener('pointermove', e => {
    const drag = activeCardDrag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const wrap = $('wrap');
    const scrollDx = wrap.scrollLeft - drag.startScrollLeft;
    const scrollDy = wrap.scrollTop - drag.startScrollTop;
    const pointerDx = e.clientX - drag.startX;
    const pointerDy = e.clientY - drag.startY;
    const dx = (pointerDx + scrollDx) / scale;
    const dy = (pointerDy + scrollDy) / scale;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;

    drag.moved = true;
    drag.card.classList.add('dragging');
    if (drag.unitElement) drag.unitElement.classList.add('unit-dragging');
    let acceptedDx = dx;
    let acceptedDy = dy;
    const obstacles = getCurrentCardObstacles(drag.collisionState.obstacles);
    const fullShiftX = dx * scale - scrollDx;
    const fullShiftY = dy * scale - scrollDy;

    if (!canPlaceCards(drag.collisionState, fullShiftX, fullShiftY, obstacles)) {
      const horizontalShiftX = fullShiftX;
      const horizontalShiftY = -scrollDy;
      const verticalShiftX = -scrollDx;
      const verticalShiftY = fullShiftY;
      const canMoveHorizontally = canPlaceCards(drag.collisionState, horizontalShiftX, horizontalShiftY, obstacles);
      const canMoveVertically = canPlaceCards(drag.collisionState, verticalShiftX, verticalShiftY, obstacles);

      if (canMoveHorizontally && canMoveVertically) {
        if (Math.abs(dx) >= Math.abs(dy)) acceptedDy = 0;
        else acceptedDx = 0;
      } else if (canMoveHorizontally) {
        acceptedDy = 0;
      } else if (canMoveVertically) {
        acceptedDx = 0;
      } else {
        drag.card.classList.add('drag-blocked');
        e.preventDefault();
        return;
      }
    }

    acceptedDx = Math.max(drag.moveLimits.minX, Math.min(drag.moveLimits.maxX, acceptedDx));
    acceptedDy = Math.max(drag.moveLimits.minY, Math.min(drag.moveLimits.maxY, acceptedDy));
    if (!canPlaceCards(
      drag.collisionState,
      acceptedDx * scale - scrollDx,
      acceptedDy * scale - scrollDy,
      obstacles
    )) {
      drag.card.classList.add('drag-blocked');
      e.preventDefault();
      return;
    }
    drag.card.classList.remove('drag-blocked');
    drag.acceptedDx = acceptedDx;
    drag.acceptedDy = acceptedDy;
    if (drag.unitElement) {
      drag.unitElement.style.setProperty('--drag-offset-x', `${acceptedDx}px`);
      drag.unitElement.style.setProperty('--drag-offset-y', `${acceptedDy}px`);
    } else {
      cardOffsets[drag.personId] = {
        x: Math.max(-10000, Math.min(10000, drag.offsetX + acceptedDx)),
        y: Math.max(-10000, Math.min(10000, drag.offsetY + acceptedDy))
      };
      applyCardOffset(drag.card, drag.personId);
    }
    if (!drag.drawFrame) {
      drag.drawFrame = requestAnimationFrame(() => {
        if (activeCardDrag) activeCardDrag.drawFrame = 0;
        drawLines();
      });
    }
    e.preventDefault();
  });

  function finishCardDrag(e) {
    const drag = activeCardDrag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    activeCardDrag = null;
    drag.card.classList.remove('dragging');
    drag.card.classList.remove('drag-blocked');
    if (drag.unitElement) drag.unitElement.classList.remove('unit-dragging');
    if (!drag.moved) return;
    if (drag.drawFrame) cancelAnimationFrame(drag.drawFrame);
    if (drag.unitElement) {
      drag.memberIds.forEach(id => {
        const offset = cardOffsets[id] || { x: 0, y: 0 };
        cardOffsets[id] = {
          x: Math.max(-10000, Math.min(10000, offset.x + drag.acceptedDx)),
          y: Math.max(-10000, Math.min(10000, offset.y + drag.acceptedDy))
        };
      });
      drag.unitElement.style.removeProperty('--drag-offset-x');
      drag.unitElement.style.removeProperty('--drag-offset-y');
      applyUnitOffset(drag.unitElement, drag.memberIds);
    }
    saveCardOffsets();
    drawLines();
    suppressCardClickId = drag.personId;
    setTimeout(() => {
      if (suppressCardClickId === drag.personId) suppressCardClickId = '';
    }, 350);
  }

  $('stage').addEventListener('pointerup', finishCardDrag);
  $('stage').addEventListener('pointercancel', finishCardDrag);

  $('stage').addEventListener('keydown', e => {
    const handle = e.target.closest('.drag-handle');
    if (!handle || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const cardEl = handle.closest('.person');
    const personId = cardEl.dataset.id;
    const offset = cardOffsets[personId] || { x: 0, y: 0 };
    const unitElement = cardEl.closest('.couple, .multi-spouse-cluster');
    const collisionState = getCardCollisionState(cardEl, unitElement);
    const memberIds = collisionState.members.map(member => member.element.dataset.id);
    const moveLimits = getOffsetMoveLimits(memberIds, collisionState, unitElement);
    const step = e.shiftKey ? 20 : 5;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx -= step;
    if (e.key === 'ArrowRight') dx += step;
    if (e.key === 'ArrowUp') dy -= step;
    if (e.key === 'ArrowDown') dy += step;
    dx = Math.max(moveLimits.minX, Math.min(moveLimits.maxX, dx));
    dy = Math.max(moveLimits.minY, Math.min(moveLimits.maxY, dy));
    if (!canPlaceCards(collisionState, dx * scale, dy * scale, collisionState.obstacles)) return;
    if (unitElement) {
      collisionState.members.forEach(member => {
        const id = member.element.dataset.id;
        const memberOffset = cardOffsets[id] || { x: 0, y: 0 };
        cardOffsets[id] = {
          x: Math.max(-10000, Math.min(10000, memberOffset.x + dx)),
          y: Math.max(-10000, Math.min(10000, memberOffset.y + dy))
        };
      });
      applyUnitOffset(unitElement, collisionState.members.map(member => member.element.dataset.id));
    } else {
      offset.x = Math.max(-10000, Math.min(10000, offset.x + dx));
      offset.y = Math.max(-10000, Math.min(10000, offset.y + dy));
      cardOffsets[personId] = offset;
      applyCardOffset(cardEl, personId);
    }
    saveCardOffsets();
    drawLines();
  });

  $('stage').addEventListener('click', e => {
    if (e.target.closest('.drag-handle')) return;
    const collapseButton = e.target.closest('[data-collapse-id]');
    if (collapseButton) {
      const id = collapseButton.dataset.collapseId;
      if (collapsedPersonIds.has(id)) collapsedPersonIds.delete(id);
      else collapsedPersonIds.add(id);
      build();
      return;
    }
    const hub = e.target.closest('.hub');
    if (hub) {
      openCouple(hub.dataset.a, hub.dataset.b);
      return;
    }
    const cardEl = e.target.closest('.person');
    if (cardEl) {
      if (suppressCardClickId === cardEl.dataset.id) {
        suppressCardClickId = '';
        e.preventDefault();
        return;
      }
      openInspector(cardEl.dataset.id);
    }
  });

  $('stage').addEventListener('pointerover', e => {
    const cardEl = e.target.closest('.person');
    if (!cardEl || (e.relatedTarget instanceof Node && cardEl.contains(e.relatedTarget))) return;
    hoveredPersonId = cardEl.dataset.id;
    drawLines();
  });

  $('stage').addEventListener('pointerout', e => {
    const cardEl = e.target.closest('.person');
    if (!cardEl || (e.relatedTarget instanceof Node && cardEl.contains(e.relatedTarget))) return;
    hoveredPersonId = null;
    drawLines();
  });

  $('stage').addEventListener('dblclick', e => {
    const cardEl = e.target.closest('.person');
    if (cardEl && !e.target.closest('.drag-handle')) {
      openPerson(cardEl.dataset.id);
    }
  });

  window.addEventListener('resize', drawLines);

  window.addEventListener('beforeprint', () => {
    if (printViewState) return;
    printViewState = {
      focusPersonId,
      collapsedPersonIds: Array.from(collapsedPersonIds),
      scale
    };
    focusPersonId = null;
    collapsedPersonIds.clear();
    hoveredPersonId = null;
    scale = 1;
    $('stage').style.transform = 'scale(1)';
    $('zoomLabel').textContent = '100%';
    build();
  });

  window.addEventListener('afterprint', () => {
    if (!printViewState) return;
    focusPersonId = printViewState.focusPersonId;
    collapsedPersonIds.clear();
    printViewState.collapsedPersonIds.forEach(id => collapsedPersonIds.add(id));
    scale = printViewState.scale;
    printViewState = null;
    $('stage').style.transform = `scale(${scale})`;
    $('zoomLabel').textContent = `${Math.round(scale * 100)}%`;
    build();
  });

  $('sampleModeBadge').hidden = !SAMPLE_MODE;
  initializeTheme();
  if (SAMPLE_MODE) document.title = `Sample Tree · ${document.title}`;
  if (!SAMPLE_MODE) initializeBoards();
  renderBoardTabs();
  loadCardOffsets();
  people = load();
  if (SAMPLE_MODE && !people.length) {
    loadSampleData();
  } else {
    fixGenerations();
    saveData();
    build();
  }
  $('wrap').scrollLeft = 0;
  $('wrap').scrollTop = 0;
})();
