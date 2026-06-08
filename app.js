(() => {
  "use strict";

  const config = window.APP_CONFIG;
  const app = document.querySelector("#app");
  const syncState = document.querySelector("#syncState");
  const logoutButton = document.querySelector("#logoutButton");
  const toastNode = document.querySelector("#toast");
  const exitConfirm = document.querySelector("#exitConfirm");
  const stayButton = document.querySelector("#stayButton");
  const leaveButton = document.querySelector("#leaveButton");
  const letters = ["A", "B", "C", "D", "E", "F"];
  const storageKeys = {
    auth: "me-qc-auth",
    progress: "me-qc-progress"
  };
  let historyReady = false;
  let appHistoryDepth = 0;

  function readStorage(key, fallback = null) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  function removeStorage(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Server-side progress remains authoritative when storage is unavailable.
    }
  }

  function createLocalId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      const bytes = new Uint32Array(4);
      window.crypto.getRandomValues(bytes);
      return `user-${Array.from(bytes, value => value.toString(16)).join("")}`;
    }
    return `user-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  const state = {
    questions: [],
    progress: loadProgress(),
    auth: loadAuth(),
    route: "home",
    mode: null,
    chapter: null,
    selectedCount: null,
    quiz: [],
    page: 0,
    answers: {},
    checked: {},
    sessionFinished: false
  };

  function historySnapshot(depth = appHistoryDepth) {
    return {
      qcApp: true,
      depth,
      route: state.route,
      mode: state.mode,
      chapter: state.chapter,
      selectedCount: state.selectedCount,
      page: state.page
    };
  }

  function initializeHistory() {
    if (historyReady || !state.auth?.token) return;
    appHistoryDepth = 0;
    history.replaceState({ qcExitGuard: true, depth: 0 }, "", location.href);
    appHistoryDepth = 1;
    history.pushState(historySnapshot(), "", location.href);
    historyReady = true;
  }

  function pushHistory() {
    if (!historyReady) return;
    appHistoryDepth += 1;
    history.pushState(historySnapshot(), "", location.href);
  }

  function replaceHistory() {
    if (!historyReady) return;
    history.replaceState(historySnapshot(), "", location.href);
  }

  function showExitConfirm() {
    exitConfirm.hidden = false;
    stayButton.focus();
  }

  function hideExitConfirm() {
    exitConfirm.hidden = true;
  }

  function loadAuth() {
    try {
      return JSON.parse(readStorage(storageKeys.auth, "null"));
    } catch {
      return null;
    }
  }

  function loadProgress() {
    const blank = {
      userId: createLocalId(),
      attempted: {},
      wrong: {},
      previewed: {},
      randomHistory: [],
      updatedAt: new Date().toISOString()
    };
    try {
      const stored = JSON.parse(readStorage(storageKeys.progress, "{}"));
      return {
        ...blank,
        ...stored,
        attempted: stored.attempted || {},
        wrong: stored.wrong || {},
        previewed: stored.previewed || {},
        randomHistory: Array.isArray(stored.randomHistory) ? stored.randomHistory : []
      };
    } catch {
      return blank;
    }
  }

  function saveProgress() {
    state.progress.updatedAt = new Date().toISOString();
    writeStorage(storageKeys.progress, JSON.stringify(state.progress));
    queueSync();
  }

  let syncTimer;
  function queueSync() {
    if (!config.apiUrl) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncProgress, 700);
  }

  async function syncProgress() {
    if (!state.auth?.token) return;
    try {
      syncState.textContent = "同步中...";
      await fetch(config.apiUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "saveProgress",
          token: state.auth.token,
          progress: state.progress
        })
      });
      syncState.textContent = "已同步試算表";
    } catch {
      syncState.textContent = "同步失敗，已存本機";
    }
  }

  async function loadQuestions() {
    if (!config.apiUrl) {
      state.questions = normalizeQuestions(window.FALLBACK_QUESTIONS);
      syncState.textContent = "示範資料 / 本機進度";
      logoutButton.hidden = true;
      render();
      return;
    }

    if (!state.auth?.token) {
      renderLogin();
      return;
    }
    await restoreSession();
  }

  async function apiPost(payload) {
    const response = await fetch(config.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    return response.json();
  }

  async function restoreSession() {
    if (!state.auth?.token) {
      renderLogin();
      return;
    }
    try {
      syncState.textContent = "載入題庫...";
      const [progressData, questionData] = await Promise.all([
        apiPost({ action: "getProgress", token: state.auth.token }),
        apiPost({ action: "getQuestions", token: state.auth.token })
      ]);
      if (!progressData.ok || !questionData.ok || !Array.isArray(questionData.questions)) {
        throw new Error("登入已失效");
      }
      state.questions = normalizeQuestions(questionData.questions);
      state.progress = { ...loadProgress(), ...progressData.progress };
      state.auth.user = progressData.user;
      writeStorage(storageKeys.auth, JSON.stringify(state.auth));
      writeStorage(storageKeys.progress, JSON.stringify(state.progress));
      showSignedInUser();
      initializeHistory();
      render();
    } catch {
      clearAuth();
      renderLogin("登入已過期，請重新登入。");
    }
  }

  function renderLogin(message = "") {
    logoutButton.hidden = true;
    syncState.textContent = "請先登入";
    app.innerHTML = `
      <div class="login-wrap">
        <form class="login-card" id="loginForm">
          <p class="eyebrow">MEMBER LOGIN</p>
          <h1>登入學習帳號</h1>
          <p class="hero-copy">登入後會載入你的預習、錯題與作答進度。</p>
          <label for="username">帳號</label>
          <input id="username" name="username" autocomplete="username" required>
          <label for="password">密碼</label>
          <div class="password-field">
            <input id="password" name="password" type="password" autocomplete="current-password" required>
            <button class="password-toggle" type="button" data-action="toggle-password" aria-controls="password" aria-pressed="false">顯示</button>
          </div>
          <button class="btn" type="submit" data-role="login-submit">登入</button>
          <p class="login-error" id="loginError">${escapeHtml(message)}</p>
        </form>
      </div>
    `;
  }

  async function login(form) {
    const button = form.querySelector("[data-role='login-submit']");
    const errorNode = form.querySelector("#loginError");
    button.disabled = true;
    button.textContent = "登入中...";
    errorNode.textContent = "";
    try {
      const data = await apiPost({
        action: "login",
        username: form.username.value.trim(),
        password: form.password.value
      });
      if (!data.ok) throw new Error(data.error || "登入失敗");
      state.auth = { token: data.token, user: data.user };
      state.questions = normalizeQuestions(data.questions || []);
      if (!state.questions.length) throw new Error("題庫載入失敗");
      state.progress = { ...loadProgress(), ...data.progress };
      writeStorage(storageKeys.auth, JSON.stringify(state.auth));
      writeStorage(storageKeys.progress, JSON.stringify(state.progress));
      state.route = "home";
      showSignedInUser();
      initializeHistory();
      render();
    } catch (error) {
      errorNode.textContent = error.message === "Invalid credentials"
        ? "帳號或密碼錯誤。"
        : error.message === "Too many attempts"
          ? "登入失敗次數過多，請於 10 分鐘後再試。"
        : "目前無法登入，請稍後再試。";
      button.disabled = false;
      button.textContent = "登入";
    }
  }

  function togglePassword(button) {
    const password = document.querySelector("#password");
    if (!password) return;
    const show = password.type === "password";
    password.type = show ? "text" : "password";
    button.textContent = show ? "隱藏" : "顯示";
    button.setAttribute("aria-pressed", String(show));
    password.focus();
  }

  function showSignedInUser() {
    syncState.textContent = state.auth?.user?.displayName || state.auth?.user?.username || "已登入";
    logoutButton.hidden = false;
  }

  function clearAuth() {
    state.auth = null;
    removeStorage(storageKeys.auth);
  }

  async function logout() {
    const token = state.auth?.token;
    clearAuth();
    state.progress = loadProgress();
    state.route = "home";
    historyReady = false;
    appHistoryDepth = 0;
    renderLogin();
    if (token) {
      try {
        await apiPost({ action: "logout", token });
      } catch {
        // The local session is already cleared.
      }
    }
  }

  function normalizeQuestions(items) {
    return items
      .filter(item => item && item.id && item.chapter && item.question)
      .map(item => ({
        ...item,
        options: Array.isArray(item.options)
          ? item.options.filter(Boolean)
          : [item.optionA, item.optionB, item.optionC, item.optionD, item.optionE].filter(Boolean),
        answer: Number.isFinite(Number(item.answer)) ? Number(item.answer) : 0
      }));
  }

  function chapters(source = state.questions) {
    return [...new Set(source.map(question => question.chapter))];
  }

  function attemptedCount() {
    return Object.keys(state.progress.attempted).length;
  }

  function previewedCount() {
    return Object.keys(state.progress.previewed).length;
  }

  function wrongQuestions() {
    return state.questions.filter(question => state.progress.wrong[question.id]);
  }

  function unseenQuestions() {
    return state.questions.filter(question => !state.progress.attempted[question.id]);
  }

  function percent(value, total) {
    return total ? Math.min(100, Math.round(value / total * 100)) : 0;
  }

  function shuffle(items) {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const target = Math.floor(Math.random() * (index + 1));
      [copy[index], copy[target]] = [copy[target], copy[index]];
    }
    return copy;
  }

  function render() {
    if (!state.questions.length) {
      app.innerHTML = `<section class="panel empty"><h2>正在載入題庫</h2><p>請稍候...</p></section>`;
      return;
    }
    if (state.route === "home") renderHome();
    if (state.route === "chapters") renderChapterPicker();
    if (state.route === "count-picker") renderCountPicker();
    if (state.route === "quiz") renderQuiz();
    if (state.route === "result") renderResult();
  }

  function renderHome() {
    const total = state.questions.length;
    const attempted = attemptedCount();
    const previewed = previewedCount();
    const wrong = wrongQuestions().length;
    const randomHistory = Array.isArray(state.progress.randomHistory)
      ? state.progress.randomHistory
      : [];
    const questionIndex = new Map(state.questions.map(question => [question.id, question]));
    app.innerHTML = `
      <section class="hero">
        <div>
          <p class="eyebrow">PUBLIC CONSTRUCTION QUALITY CONTROL</p>
          <h1>每天刷題，就會順利通過考試！</h1>
          <p class="hero-copy">依章節預習、練習與複習錯題。作答紀錄會自動保存，隨機測驗也會確保每個章節至少出現一題。</p>
          <div class="stats">
            <div class="stat"><strong>${attempted}</strong><span>已作答題目</span></div>
            <div class="stat"><strong>${wrong}</strong><span>目前錯題</span></div>
            <div class="stat"><strong>${total - attempted}</strong><span>尚未作答</span></div>
          </div>
        </div>
        <div class="progress-card">
          <span>預習總進度</span>
          <div class="big-number">${percent(previewed, total)}%</div>
          <small>已預習 ${previewed} / ${total} 題</small>
          <div class="progress-track"><div class="progress-fill" style="width:${percent(previewed, total)}%"></div></div>
        </div>
      </section>

      <section class="mode-grid" aria-label="學習模式">
        ${modeCard("random", "RND", "隨機測驗", "各章至少一題", "primary")}
        ${modeCard("practice", "SEQ", "依序練習", "依章節進行測驗")}
        ${modeCard("preview", "PRE", "預習模式", "每頁五題看答案")}
        ${modeCard("wrong", "ERR", "錯題複習", `${wrong} 題待加強`)}
        ${modeCard("unseen", "NEW", "尚未做過", `${total - attempted} 題未作答`)}
      </section>

      <section class="panel history-panel">
        <div class="section-head">
          <div>
            <p class="eyebrow">RANDOM TEST HISTORY</p>
            <h2>隨機測驗紀錄</h2>
          </div>
          <span class="history-count">共 ${randomHistory.length} 次</span>
        </div>
        ${randomHistory.length
          ? `<div class="history-list">${randomHistory.map((record, index) => renderRandomHistory(record, index, questionIndex)).join("")}</div>`
          : `<div class="empty history-empty"><h3>尚無隨機測驗紀錄</h3><p>完成一次隨機測驗後，日期、成績與錯題會顯示在這裡。</p></div>`
        }
      </section>

      <section class="panel">
        <div class="section-head">
          <div><p class="eyebrow">COURSES</p><h2>課程章節</h2></div>
          <button class="btn secondary" data-mode="practice">選擇章節練習</button>
        </div>
        <div class="chapter-grid">
          ${chapters().map(chapter => chapterCard(chapter, state.questions)).join("")}
        </div>
      </section>
    `;
  }

  function renderRandomHistory(record, index, questionIndex) {
    const total = Math.max(0, Number(record.total) || 0);
    const correct = Math.max(0, Number(record.correct) || 0);
    const wrongIds = Array.isArray(record.wrongQuestionIds)
      ? record.wrongQuestionIds
      : (Array.isArray(record.wrongQuestions) ? record.wrongQuestions.map(item => item.id) : []);
    const wrongQuestions = wrongIds.map(id => questionIndex.get(id)).filter(Boolean);
    const wrong = wrongQuestions.length;
    const accuracy = total ? Math.round(correct / total * 100) : 0;
    const chaptersText = Array.isArray(record.chapters) && record.chapters.length
      ? record.chapters.join("、")
      : "隨機章節";
    return `
      <details class="history-card" ${index === 0 ? "open" : ""}>
        <summary>
          <div class="history-summary-main">
            <strong>🎲 隨機測驗</strong>
            <span>${escapeHtml(shortenText(chaptersText, 54))}</span>
          </div>
          <div class="history-summary-side">
            <time>${escapeHtml(formatHistoryDate(record.completedAt))}</time>
            <span class="history-wrong-toggle">${wrong ? `▼ ${wrong} 題錯誤` : "全部答對"}</span>
          </div>
          <button class="history-delete" type="button" data-action="delete-history" data-history-id="${escapeAttribute(record.id)}" aria-label="刪除這筆測驗紀錄">刪除</button>
        </summary>
        <div class="history-body">
          <div class="history-stats">
            <div><strong>${total}</strong><span>總題數</span></div>
            <div class="is-correct"><strong>${correct}</strong><span>答對</span></div>
            <div class="is-wrong"><strong>${wrong}</strong><span>答錯</span></div>
            <div class="is-rate"><strong>${accuracy}%</strong><span>正確率</span></div>
          </div>
          ${wrongQuestions.length
            ? `<div class="history-wrong-list">${wrongQuestions.map(renderHistoryWrongQuestion).join("")}</div>`
            : `<div class="history-perfect">本次測驗全部答對！</div>`
          }
        </div>
      </details>
    `;
  }

  function renderHistoryWrongQuestion(item) {
    return `
      <article class="history-wrong-item">
        <div class="history-question-meta">
          <span>${escapeHtml(formatQuestionNumber(item.id))}</span>
          <small>${escapeHtml(item.chapter)}</small>
        </div>
        <p>${escapeHtml(item.question)}</p>
        <div class="history-options">
          ${item.options.map((option, index) => `
            <div class="history-option ${index === item.answer ? "correct" : ""}">
              <span class="history-option-key">${letters[index]}</span>
              <span>${escapeHtml(option)}</span>
              ${index === item.answer ? `<strong>正確答案 ✓</strong>` : ""}
            </div>
          `).join("")}
        </div>
      </article>
    `;
  }

  function formatHistoryDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "日期不明";
    const parts = new Intl.DateTimeFormat("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`;
  }

  function formatQuestionNumber(id) {
    const match = String(id || "").match(/(\d+)$/);
    return match ? `No.${Number(match[1])}` : String(id || "題號不明");
  }

  function shortenText(value, maxLength) {
    const text = String(value || "");
    return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
  }

  function modeCard(mode, icon, title, description, className = "") {
    return `
      <button class="mode-card ${className}" data-mode="${mode}">
        <span class="mode-icon">${icon}</span>
        <strong>${title}</strong>
        <small>${description}</small>
      </button>
    `;
  }

  function completedIdsForMode(mode) {
    return mode === "preview" ? state.progress.previewed : state.progress.attempted;
  }

  function progressForQuestions(source, mode) {
    const completedIds = completedIdsForMode(mode);
    const completed = source.filter(question => completedIds[question.id]).length;
    return { completed, total: source.length };
  }

  function progressMarkup(completed, total, compact = false) {
    return `
      <div class="inline-progress ${compact ? "compact" : ""}">
        <div class="inline-progress-label">
          <span>${completed} / ${total} 題</span>
          <strong>${percent(completed, total)}%</strong>
        </div>
        <div class="inline-progress-track">
          <div class="inline-progress-fill" style="width:${percent(completed, total)}%"></div>
        </div>
      </div>
    `;
  }

  function chapterCard(chapter, source, mode = "practice") {
    const chapterQuestions = source.filter(question => question.chapter === chapter);
    const count = chapterQuestions.length;
    const showProgress = mode === "practice" || mode === "preview";
    const progress = progressForQuestions(chapterQuestions, mode);
    return `
      <button class="chapter-card" data-chapter="${escapeAttribute(chapter)}" data-mode="${mode}">
        ${escapeHtml(chapter)}
        ${showProgress
          ? progressMarkup(progress.completed, progress.total, true)
          : `<small>${count} 題</small>`
        }
      </button>
    `;
  }

  function renderChapterPicker() {
    const source = sourceForMode(state.mode);
    const availableChapters = chapters(source);
    const titles = {
      practice: ["依序練習", "選擇一個章節開始作答"],
      preview: ["預習模式", "每頁五題，作答後立即顯示解析"],
      wrong: ["錯題複習", "只顯示曾經答錯且尚未答對的題目"],
      unseen: ["尚未做過", "完成作答後，題目會自動移出這個區域"]
    };
    const [title, description] = titles[state.mode];

    app.innerHTML = `
      <button class="btn secondary back-btn" data-action="home">返回首頁</button>
      <section class="panel">
        <p class="eyebrow">${escapeHtml(description)}</p>
        <div class="section-head">
          <h2>${escapeHtml(title)}</h2>
          <div class="section-actions">
            ${state.mode === "wrong" && source.length
              ? `<button class="btn secondary" data-action="wrong-random">隨機抽題</button>`
              : ""}
            ${source.length ? `<button class="btn" data-action="all-in-mode">全部章節</button>` : ""}
          </div>
        </div>
        ${source.length
          ? `<div class="chapter-grid">${availableChapters.map(chapter => chapterCard(chapter, source, state.mode)).join("")}</div>`
          : `<div class="empty"><h3>這裡目前沒有題目</h3><p>${state.mode === "wrong" ? "答錯的題目會自動收進來，重新答對後會移除。" : "所有題目都已經作答過了。"}</p></div>`
        }
      </section>
    `;
  }

  function sourceForMode(mode) {
    if (mode === "wrong") return wrongQuestions();
    if (mode === "unseen") return unseenQuestions();
    return state.questions;
  }

  function startMode(mode, chapter = null) {
    state.mode = mode;
    state.chapter = chapter;
    state.page = 0;
    state.answers = {};
    state.checked = {};
    state.sessionFinished = false;

    if (mode === "random") {
      state.route = "count-picker";
    } else if (!chapter) {
      state.route = "chapters";
    } else {
      const source = sourceForMode(mode).filter(question => chapter === "__all__" || question.chapter === chapter);
      state.quiz = mode === "preview" ? source : [...source];
      state.route = "quiz";
    }
    pushHistory();
    render();
  }

  function renderCountPicker() {
    const isWrong = state.mode === "wrong";
    const available = isWrong ? wrongQuestions().length : state.questions.length;
    const title = isWrong ? "錯題隨機複習" : "隨機測驗";
    const description = isWrong
      ? `目前共有 ${available} 題錯題，題目會隨機抽取。`
      : "每個章節至少會抽到一題，再隨機補足所選題數。";

    app.innerHTML = `
      <button class="btn secondary back-btn" data-action="${isWrong ? "chapters" : "home"}">返回</button>
      <section class="panel count-picker">
        <p class="eyebrow">SELECT QUESTION COUNT</p>
        <h2>${title}</h2>
        <p class="hero-copy">${description}</p>
        <div class="count-options">
          ${[30, 50, 100].map(count => `
            <button class="count-option" data-count="${count}">
              <strong>${count}</strong>
              <span>題</span>
              ${available < count ? `<small>將使用現有 ${available} 題</small>` : ""}
            </button>
          `).join("")}
        </div>
      </section>
    `;
  }

  function startCountedQuiz(count) {
    state.selectedCount = count;
    state.page = 0;
    state.answers = {};
    state.checked = {};
    state.sessionFinished = false;
    state.chapter = "__random__";
    state.quiz = state.mode === "wrong"
      ? shuffle(wrongQuestions()).slice(0, count)
      : buildBalancedRandomQuiz(count);
    if (!state.quiz.length) {
      state.route = "chapters";
      toast("目前沒有可供練習的題目");
    } else {
      state.route = "quiz";
    }
    pushHistory();
    render();
  }

  function buildBalancedRandomQuiz(count) {
    const grouped = Object.groupBy
      ? Object.groupBy(state.questions, question => question.chapter)
      : state.questions.reduce((result, question) => {
          (result[question.chapter] ||= []).push(question);
          return result;
        }, {});
    const guaranteed = Object.values(grouped).map(group => shuffle(group)[0]);
    const used = new Set(guaranteed.map(question => question.id));
    const remaining = shuffle(state.questions.filter(question => !used.has(question.id)));
    const target = Math.min(state.questions.length, Math.max(guaranteed.length, count));
    return shuffle([...guaranteed, ...remaining.slice(0, Math.max(0, target - guaranteed.length))]);
  }

  function renderQuiz() {
    if (!state.quiz.length) {
      state.route = "chapters";
      replaceHistory();
      render();
      return;
    }

    const perPage = config.questionsPerPage;
    const pages = Math.ceil(state.quiz.length / perPage);
    const pageQuestions = state.quiz.slice(state.page * perPage, (state.page + 1) * perPage);
    const title = state.mode === "random"
      ? "隨機測驗"
      : state.chapter === "__random__"
        ? "錯題隨機複習"
        : state.chapter === "__all__"
          ? "全部章節"
          : state.chapter;
    const persistentProgress = progressForQuestions(
      state.chapter === "__all__" || state.chapter === "__random__"
        ? state.quiz
        : state.questions.filter(question => question.chapter === state.chapter),
      state.mode
    );
    const showPersistentProgress = state.mode === "practice" || state.mode === "preview";

    app.innerHTML = `
      <button class="btn secondary back-btn" data-action="${state.mode === "random" ? "home" : "chapters"}">離開本次練習</button>
      <section class="panel">
        <div class="quiz-head">
          <div>
            <p class="eyebrow">${modeName(state.mode)}</p>
            <h2>${escapeHtml(title)}</h2>
          </div>
          <div class="quiz-meta">第 ${state.page + 1} / ${pages} 頁・共 ${state.quiz.length} 題</div>
        </div>
        ${showPersistentProgress
          ? progressMarkup(persistentProgress.completed, persistentProgress.total)
          : progressMarkup(Object.keys(state.checked).length, state.quiz.length)
        }
        ${pageQuestions.map((question, index) => renderQuestion(question, state.page * perPage + index)).join("")}
        <div class="quiz-footer">
          <button class="btn secondary" data-action="prev-page" ${state.page === 0 ? "disabled" : ""}>上一頁</button>
          ${state.page === pages - 1
            ? `<button class="btn" data-action="finish">完成本次練習</button>`
            : `<button class="btn" data-action="next-page">下一頁</button>`
          }
        </div>
      </section>
    `;

    if (state.mode === "preview") {
      pageQuestions.forEach(question => {
        state.progress.previewed[question.id] = true;
      });
      saveProgress();
      const refreshed = progressForQuestions(
        state.chapter === "__all__"
          ? state.quiz
          : state.questions.filter(question => question.chapter === state.chapter),
        state.mode
      );
      const bar = app.querySelector(".inline-progress");
      if (bar) bar.outerHTML = progressMarkup(refreshed.completed, refreshed.total);
    }
  }

  function renderQuestion(question, questionIndex) {
    const selected = state.answers[question.id];
    const checked = state.checked[question.id];
    const reveal = state.mode === "preview" || checked;
    return `
      <article class="question-card">
        <span class="question-number">第 ${questionIndex + 1} 題・${escapeHtml(question.chapter)}</span>
        <div class="question-text">${escapeHtml(question.question)}</div>
        <div class="options">
          ${question.options.map((option, index) => {
            let className = selected === index ? "selected" : "";
            if (reveal && index === question.answer) className = "correct";
            if (reveal && selected === index && index !== question.answer) className = "wrong";
            return `
              <button class="option ${className}" data-answer-id="${escapeAttribute(question.id)}" data-answer-index="${index}" ${checked ? "disabled" : ""}>
                <span class="option-key">${letters[index]}</span>
                <span>${escapeHtml(option)}</span>
              </button>
            `;
          }).join("")}
        </div>
        ${selected !== undefined && !checked && state.mode !== "preview"
          ? `<button class="btn answer-check" data-check-id="${escapeAttribute(question.id)}" style="margin-top:14px">確認答案</button>`
          : ""}
        ${reveal
          ? `<div class="explanation"><strong>答案：${letters[question.answer]}</strong>${question.explanation ? `<br>${escapeHtml(question.explanation)}` : ""}</div>`
          : ""}
      </article>
    `;
  }

  function chooseAnswer(id, answerIndex) {
    if (state.checked[id]) return;
    state.answers[id] = answerIndex;
    if (state.mode === "preview") checkAnswer(id);
    renderQuiz();
  }

  function checkAnswer(id) {
    const question = state.questions.find(item => item.id === id);
    if (!question || state.answers[id] === undefined) return;
    const correct = state.answers[id] === question.answer;
    state.checked[id] = true;
    state.progress.attempted[id] = {
      correct,
      answer: state.answers[id],
      at: new Date().toISOString()
    };
    if (correct) delete state.progress.wrong[id];
    else state.progress.wrong[id] = (state.progress.wrong[id] || 0) + 1;
    saveProgress();
  }

  function checkVisiblePage() {
    const pageQuestions = state.quiz.slice(
      state.page * config.questionsPerPage,
      (state.page + 1) * config.questionsPerPage
    );
    pageQuestions.forEach(question => {
      if (state.answers[question.id] !== undefined && !state.checked[question.id]) checkAnswer(question.id);
    });
  }

  function finishQuiz() {
    checkVisiblePage();
    if (state.mode === "random" && !state.sessionFinished) {
      recordRandomHistory();
    }
    state.sessionFinished = true;
    state.route = "result";
    pushHistory();
    render();
  }

  function recordRandomHistory() {
    const answered = state.quiz.filter(question => state.checked[question.id]);
    const correct = answered.filter(question => state.answers[question.id] === question.answer);
    const wrongQuestionIds = answered
      .filter(question => state.answers[question.id] !== question.answer)
      .map(question => question.id);
    const history = Array.isArray(state.progress.randomHistory)
      ? state.progress.randomHistory
      : [];
    history.unshift({
      id: createLocalId(),
      completedAt: new Date().toISOString(),
      total: state.quiz.length,
      answered: answered.length,
      correct: correct.length,
      chapters: chapters(state.quiz),
      wrongQuestionIds
    });
    state.progress.randomHistory = history.slice(0, 100);
    saveProgress();
  }

  function deleteRandomHistory(id) {
    if (!window.confirm("確定要刪除這筆隨機測驗紀錄嗎？")) return;
    state.progress.randomHistory = (state.progress.randomHistory || [])
      .filter(record => record.id !== id);
    saveProgress();
    renderHome();
    toast("測驗紀錄已刪除");
  }

  function renderResult() {
    const answered = state.quiz.filter(question => state.checked[question.id]);
    const correct = answered.filter(question => state.answers[question.id] === question.answer).length;
    app.innerHTML = `
      <section class="panel">
        <p class="eyebrow">SESSION COMPLETE</p>
        <div class="result-row">
          <div>
            <h2>本次練習完成</h2>
            <p class="quiz-meta">已作答 ${answered.length} 題，答對 ${correct} 題。</p>
          </div>
          <div class="result-score">${answered.length ? Math.round(correct / answered.length * 100) : 0} 分</div>
        </div>
        <div class="quiz-footer">
          <button class="btn secondary" data-action="home">回首頁</button>
          <button class="btn" data-action="retry">再練習一次</button>
        </div>
      </section>
    `;
  }

  function modeName(mode) {
    return ({
      random: "隨機測驗",
      practice: "依序練習",
      preview: "預習模式",
      wrong: "錯題複習",
      unseen: "尚未做過"
    })[mode] || "";
  }

  function toast(message) {
    toastNode.textContent = message;
    toastNode.classList.add("show");
    setTimeout(() => toastNode.classList.remove("show"), 2600);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function escapeAttribute(value) {
    return escapeHtml(value);
  }

  document.addEventListener("click", event => {
    const modeButton = event.target.closest("[data-mode]");
    const countButton = event.target.closest("[data-count]");
    const actionButton = event.target.closest("[data-action]");
    const answerButton = event.target.closest("[data-answer-id]");
    const checkButton = event.target.closest("[data-check-id]");

    if (answerButton) {
      chooseAnswer(answerButton.dataset.answerId, Number(answerButton.dataset.answerIndex));
      return;
    }
    if (countButton) {
      startCountedQuiz(Number(countButton.dataset.count));
      return;
    }
    if (checkButton) {
      checkAnswer(checkButton.dataset.checkId);
      renderQuiz();
      return;
    }
    if (modeButton) {
      startMode(modeButton.dataset.mode, modeButton.dataset.chapter || null);
      return;
    }
    if (!actionButton) return;

    const action = actionButton.dataset.action;
    if (action === "toggle-password") {
      togglePassword(actionButton);
      return;
    }
    if (action === "home") {
      state.route = "home";
      state.page = 0;
      pushHistory();
      render();
    }
    if (action === "chapters") {
      state.route = "chapters";
      state.page = 0;
      pushHistory();
      render();
    }
    if (action === "all-in-mode") startMode(state.mode, "__all__");
    if (action === "wrong-random") {
      state.mode = "wrong";
      state.route = "count-picker";
      pushHistory();
      render();
    }
    if (action === "delete-history") {
      event.preventDefault();
      event.stopPropagation();
      deleteRandomHistory(actionButton.dataset.historyId);
    }
    if (action === "prev-page") {
      checkVisiblePage();
      state.page = Math.max(0, state.page - 1);
      pushHistory();
      renderQuiz();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (action === "next-page") {
      checkVisiblePage();
      state.page += 1;
      pushHistory();
      renderQuiz();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (action === "finish") finishQuiz();
    if (action === "retry") {
      if (state.chapter === "__random__" || state.mode === "random") {
        startCountedQuiz(state.selectedCount || 30);
      } else {
        startMode(state.mode, state.chapter);
      }
    }
  });

  document.addEventListener("submit", event => {
    if (event.target.id !== "loginForm") return;
    event.preventDefault();
    login(event.target);
  });

  logoutButton.addEventListener("click", logout);

  stayButton.addEventListener("click", hideExitConfirm);

  leaveButton.addEventListener("click", () => {
    hideExitConfirm();
    history.go(-(appHistoryDepth + 1));
  });

  window.addEventListener("popstate", event => {
    if (!historyReady) return;

    const wasHome = state.route === "home";
    appHistoryDepth = Number(event.state?.depth) || 0;

    if (!exitConfirm.hidden) {
      appHistoryDepth += 1;
      history.pushState(historySnapshot(), "", location.href);
      hideExitConfirm();
      return;
    }

    if (wasHome) {
      appHistoryDepth += 1;
      history.pushState(historySnapshot(), "", location.href);
      showExitConfirm();
      return;
    }

    if (event.state?.qcExitGuard) {
      appHistoryDepth += 1;
      history.pushState(historySnapshot(), "", location.href);
      showExitConfirm();
      return;
    }

    if (!event.state?.qcApp) return;
    hideExitConfirm();
    state.route = event.state.route || "home";
    state.mode = event.state.mode || null;
    state.chapter = event.state.chapter || null;
    state.selectedCount = event.state.selectedCount || null;
    state.page = Number(event.state.page) || 0;
    render();
    window.scrollTo({ top: 0, behavior: "auto" });
  });

  loadQuestions();
})();
