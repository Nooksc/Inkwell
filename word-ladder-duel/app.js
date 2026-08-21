(function () {
  const WORDS = WORD_LIST.map(w => w.toLowerCase());
  const WORD_SET = new Set(WORDS);

  // --- Graph construction: connect words that differ by exactly one letter ---
  function differsByOne(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        diff++;
        if (diff > 1) return false;
      }
    }
    return diff === 1;
  }

  function diffIndex(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return i;
    }
    return -1;
  }

  const adjacency = new Map();
  (function buildGraph() {
    // Bucket by "wildcard" patterns (e.g. b_ll) so we don't do a full O(n^2) scan.
    const buckets = new Map();
    WORDS.forEach(word => {
      for (let i = 0; i < word.length; i++) {
        const pattern = word.slice(0, i) + "_" + word.slice(i + 1);
        if (!buckets.has(pattern)) buckets.set(pattern, []);
        buckets.get(pattern).push(word);
      }
    });
    WORDS.forEach(word => adjacency.set(word, new Set()));
    buckets.forEach(group => {
      if (group.length < 2) return;
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          if (group[i] === group[j]) continue;
          adjacency.get(group[i]).add(group[j]);
          adjacency.get(group[j]).add(group[i]);
        }
      }
    });
  })();

  function bfsDistances(source) {
    const dist = new Map([[source, 0]]);
    const prev = new Map();
    const queue = [source];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const d = dist.get(cur);
      for (const next of adjacency.get(cur)) {
        if (!dist.has(next)) {
          dist.set(next, d + 1);
          prev.set(next, cur);
          queue.push(next);
        }
      }
    }
    return { dist, prev };
  }

  const DIFFICULTY_RANGES = {
    easy: [3, 4],
    medium: [5, 5],
    hard: [6, 9]
  };

  function pickPuzzle(difficulty) {
    const [lo, hi] = DIFFICULTY_RANGES[difficulty];
    const candidates = WORDS.filter(w => adjacency.get(w).size > 0);
    for (let attempt = 0; attempt < 60; attempt++) {
      const start = candidates[Math.floor(Math.random() * candidates.length)];
      const { dist } = bfsDistances(start);
      const targets = [];
      dist.forEach((d, word) => {
        if (d >= lo && d <= hi) targets.push(word);
      });
      if (targets.length > 0) {
        const target = targets[Math.floor(Math.random() * targets.length)];
        return { start, target, par: dist.get(target) };
      }
    }
    // Fallback: widen the net if the random attempts above didn't land one.
    for (const start of candidates) {
      const { dist } = bfsDistances(start);
      let best = null;
      dist.forEach((d, word) => {
        if (d >= lo && (!best || d < best.d)) best = { word, d };
      });
      if (best) return { start, target: best.word, par: best.d };
    }
    throw new Error("Could not find a puzzle with the current word list.");
  }

  // --- Game state ---
  const state = {
    start: null,
    target: null,
    par: null,
    chain: [],
    startedAt: null,
    finished: false,
    timerHandle: null
  };

  const el = {
    startWord: document.getElementById("startWord"),
    targetWord: document.getElementById("targetWord"),
    ladder: document.getElementById("ladder"),
    guessForm: document.getElementById("guessForm"),
    guessInput: document.getElementById("guessInput"),
    message: document.getElementById("message"),
    movesStat: document.getElementById("movesStat"),
    parStat: document.getElementById("parStat"),
    timeStat: document.getElementById("timeStat"),
    difficulty: document.getElementById("difficulty"),
    newGameBtn: document.getElementById("newGameBtn"),
    hintBtn: document.getElementById("hintBtn"),
    undoBtn: document.getElementById("undoBtn"),
    winOverlay: document.getElementById("winOverlay"),
    winSummary: document.getElementById("winSummary"),
    playAgainBtn: document.getElementById("playAgainBtn")
  };

  function setMessage(text, type) {
    el.message.textContent = text || "";
    el.message.className = "message" + (type ? " " + type : "");
  }

  function formatTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m + ":" + String(s).padStart(2, "0");
  }

  function renderLadder() {
    el.ladder.innerHTML = "";
    state.chain.forEach((word, idx) => {
      const rung = document.createElement("div");
      rung.className = "rung";
      const prev = idx > 0 ? state.chain[idx - 1] : null;
      const changed = prev ? diffIndex(prev, word) : -1;
      for (let i = 0; i < word.length; i++) {
        const letterEl = document.createElement("div");
        letterEl.className = "letter" + (i === changed ? " changed" : "");
        letterEl.textContent = word[i];
        rung.appendChild(letterEl);
      }
      el.ladder.appendChild(rung);
    });
  }

  function updateStats() {
    el.movesStat.textContent = String(state.chain.length - 1);
    el.parStat.textContent = state.par;
  }

  function stopTimer() {
    if (state.timerHandle) {
      clearInterval(state.timerHandle);
      state.timerHandle = null;
    }
  }

  function tickTimer() {
    if (!state.startedAt) return;
    const elapsed = Math.floor((Date.now() - state.startedAt) / 1000);
    el.timeStat.textContent = formatTime(elapsed);
  }

  function startTimerIfNeeded() {
    if (state.startedAt) return;
    state.startedAt = Date.now();
    state.timerHandle = setInterval(tickTimer, 1000);
  }

  function newGame() {
    stopTimer();
    const difficulty = el.difficulty.value;
    const puzzle = pickPuzzle(difficulty);
    state.start = puzzle.start;
    state.target = puzzle.target;
    state.par = puzzle.par;
    state.chain = [puzzle.start];
    state.startedAt = null;
    state.finished = false;

    el.startWord.textContent = puzzle.start;
    el.targetWord.textContent = puzzle.target;
    el.timeStat.textContent = "0:00";
    el.winOverlay.classList.add("hidden");
    setMessage("Change one letter to start climbing.", null);
    renderLadder();
    updateStats();
    el.guessInput.value = "";
    el.guessInput.focus();
  }

  function currentWord() {
    return state.chain[state.chain.length - 1];
  }

  function handleWin() {
    state.finished = true;
    stopTimer();
    const elapsed = state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0;
    const moves = state.chain.length - 1;
    const parText = moves <= state.par
      ? `You matched or beat par (${state.par})!`
      : `Par was ${state.par} — so close!`;
    el.winSummary.textContent = `Solved in ${moves} move${moves === 1 ? "" : "s"} and ${formatTime(elapsed)}. ${parText}`;
    el.winOverlay.classList.remove("hidden");
  }

  function submitGuess(raw) {
    if (state.finished) return;
    const guess = raw.trim().toLowerCase();
    const cur = currentWord();

    if (guess.length !== cur.length) {
      setMessage(`Word must be ${cur.length} letters long.`, "error");
      return;
    }
    if (guess === cur) {
      setMessage("That's the same word — change one letter.", "error");
      return;
    }
    if (!differsByOne(cur, guess)) {
      setMessage("Change exactly one letter from the previous word.", "error");
      return;
    }
    if (!WORD_SET.has(guess)) {
      setMessage(`"${guess}" isn't in the word list.`, "error");
      return;
    }
    if (state.chain.includes(guess)) {
      setMessage("You already used that word in this chain.", "error");
      return;
    }

    state.chain.push(guess);
    startTimerIfNeeded();
    renderLadder();
    updateStats();
    setMessage("", null);

    if (guess === state.target) {
      handleWin();
    }
  }

  function useHint() {
    if (state.finished) return;
    const cur = currentWord();
    const { dist, prev } = bfsDistances(state.target);
    if (!dist.has(cur)) {
      setMessage("No path found from here — try Undo.", "error");
      return;
    }
    // Walk back from target to find the neighbor of `cur` that's one step closer.
    let step = state.target;
    let path = [step];
    while (step !== cur) {
      step = prev.get(step);
      path.push(step);
    }
    path.reverse();
    const next = path[1];
    if (!next) {
      setMessage("Already at the target!", null);
      return;
    }
    state.chain.push(next);
    startTimerIfNeeded();
    renderLadder();
    updateStats();
    setMessage(`Hint: tried "${next}".`, "success");
    if (next === state.target) handleWin();
  }

  function undoMove() {
    if (state.finished) return;
    if (state.chain.length <= 1) {
      setMessage("Nothing to undo yet.", null);
      return;
    }
    state.chain.pop();
    renderLadder();
    updateStats();
    setMessage("Move undone.", null);
  }

  el.guessForm.addEventListener("submit", e => {
    e.preventDefault();
    submitGuess(el.guessInput.value);
    el.guessInput.value = "";
    el.guessInput.focus();
  });

  el.newGameBtn.addEventListener("click", newGame);
  el.playAgainBtn.addEventListener("click", newGame);
  el.hintBtn.addEventListener("click", useHint);
  el.undoBtn.addEventListener("click", undoMove);
  el.difficulty.addEventListener("change", newGame);

  newGame();
})();
