/**
 * AI 비서실 — 정적 프론트엔드
 * 4인(산이·솜이·원이·부이) + 나, 자동 회의 중계.
 * 세션 토큰은 sessionStorage 에만 둔다. 비밀값은 이 파일에 없다.
 */
(() => {
  "use strict";

  const CFG = window.AI_OFFICE_CONFIG || {};
  const BASE = String(CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  const SESSION_KEY = "ai-office.session";
  const COMPOSER_KEY = "ai-office.composer";
  const HIDDEN_KEY = "ai-office.hidden";
  const POLL_DESK_MS = Number(CFG.POLL_DESK_MS || 25000);
  const POLL_ROOM_MS = Number(CFG.POLL_ROOM_MS || 28000);
  const ME = ["web", "agent-room"];

  const AGENTS = [
    { id: "pickle", label: "산이", emoji: "🌿", color: "var(--pickle)" },
    { id: "pickle2", label: "솜이", emoji: "🧰", color: "var(--pickle2)" },
    { id: "muse", label: "원이", emoji: "🎨", color: "var(--muse)" },
    { id: "vooy", label: "부이", emoji: "🐥", color: "var(--vooy)" },
  ];
  const AGENT_BY_ID = Object.fromEntries(AGENTS.map((agent) => [agent.id, agent]));

  // @멘션 후보 (입력창 자동완성 순서)
  const MENTION_ALL = { label: "전체", emoji: "📣", color: "#b9a6ff" };
  const MENTION_OPTIONS = [
    { key: "산이", agent: "pickle", hint: "피클·pickle", aliases: ["산이", "피클", "pickle"] },
    {
      key: "솜이",
      agent: "pickle2",
      hint: "부하피클·pickle2",
      aliases: ["솜이", "부하피클", "부하", "제2피클", "pickle2"],
    },
    { key: "원이", agent: "muse", hint: "뮤즈·muse", aliases: ["원이", "뮤즈", "muse"] },
    { key: "부이", agent: "vooy", hint: "vooy", aliases: ["부이", "vooy"] },
    { key: "전체", agent: null, hint: "4명 모두", aliases: ["전체", "모두", "all"] },
  ];

  // 말풍선에서 @이름 을 배지로 보여줄 때 쓰는 표 (서버와 같은 별칭)
  const MENTION_RENDER_RE =
    /@(부하피클|제2피클|pickle2|솜이|부하|산이|피클|pickle|원이|뮤즈|muse|부이|vooy|전체|모두|all)/gi;
  const MENTION_KEY_AGENT = {
    산이: "pickle",
    피클: "pickle",
    pickle: "pickle",
    솜이: "pickle2",
    부하피클: "pickle2",
    부하: "pickle2",
    제2피클: "pickle2",
    pickle2: "pickle2",
    원이: "muse",
    뮤즈: "muse",
    muse: "muse",
    부이: "vooy",
    vooy: "vooy",
    전체: "all",
    모두: "all",
    all: "all",
  };

  const state = {
    session: null,
    tab: "desk",
    deskTarget: "pickle",
    roomTarget: "pickle",
    mode: "single",
    turns: 4,
    participants: AGENTS.map((agent) => agent.id),
    feed: [],
    hidden: new Set(),
    hideStack: [],
    timers: {},
    lastAck: new Set(),
    sending: false,
    booted: false,
  };

  const $ = (selector) => document.querySelector(selector);

  const els = {
    gate: $("#login-gate"),
    gateStatus: $("#gate-status"),
    googleSlot: $("#google-button"),
    office: $("#office"),
    owner: $("#office-owner"),
    toast: $("#toast"),
    deskTargets: $("#desk-targets"),
    deskInput: $("#desk-input"),
    deskSend: $("#desk-send"),
    deskOut: $("#desk-out"),
    deskIn: $("#desk-in"),
    deskCount: $("#desk-count"),
    roomTargets: $("#room-targets"),
    roomFeed: $("#room-feed"),
    roomStatus: $("#room-status"),
    roomSub: $("#room-sub"),
    roomForm: $("#room-form"),
    roomInput: $("#room-input"),
    meetingRow: $("#meeting-row"),
    turnPills: $("#turn-pills"),
    participants: $("#participants"),
    undoHide: $("#undo-hide"),
    clearRoom: $("#clear-room"),
    refresh: $("#refresh-btn"),
    logout: $("#logout-btn"),
  };

  // ------------------------------------------------------------- 작은 도구
  const store = {
    get(key, fallback = null) {
      try {
        const raw = sessionStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        sessionStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* 저장 불가(사생활 보호 모드) — 무시 */
      }
    },
    remove(key) {
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    },
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  let toastTimer = null;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove("hidden");
    requestAnimationFrame(() => els.toast.classList.add("is-on"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove("is-on");
      setTimeout(() => els.toast.classList.add("hidden"), 200);
    }, 2400);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Seoul",
    });
  }

  function fmtDay(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("ko-KR", {
      month: "long",
      day: "numeric",
      weekday: "short",
      timeZone: "Asia/Seoul",
    });
  }

  function parseMeeting(text) {
    const match = /^\[자동 회의 (\d+)\/(\d+)\] 주제: ?([^\n]*)\n?([\s\S]*)$/.exec(text || "");
    if (!match) return null;
    return {
      turn: Number(match[1]),
      max: Number(match[2]),
      topic: (match[3] || "").trim(),
      body: (match[4] || "").trim(),
    };
  }

  function isMine(item) {
    return ME.includes(item.source);
  }

  function agentOf(item) {
    return AGENT_BY_ID[item.target] || AGENT_BY_ID[item.source] || null;
  }

  // ------------------------------------------------------------- @멘션 표시
  function mentionNodes(text) {
    const source = String(text === undefined || text === null ? "" : text);
    const nodes = [];
    let last = 0;
    let match;
    MENTION_RENDER_RE.lastIndex = 0;
    while ((match = MENTION_RENDER_RE.exec(source)) !== null) {
      if (match.index > last) nodes.push(document.createTextNode(source.slice(last, match.index)));
      const agent = MENTION_KEY_AGENT[String(match[1] || "").toLowerCase()] || "all";
      const badge = el("span", "mention", match[0]);
      badge.dataset.agent = agent;
      nodes.push(badge);
      last = match.index + match[0].length;
    }
    if (last < source.length) nodes.push(document.createTextNode(source.slice(last)));
    return nodes;
  }

  /** 본문을 XSS 없이(@이름 만 배지로) 채워 넣는다. */
  function richText(node, text) {
    node.replaceChildren(...mentionNodes(text));
    return node;
  }

  function mentionChips(targets) {
    const row = el("div", "msg-mentions");
    (targets || []).forEach((id) => {
      const agent = AGENT_BY_ID[id];
      if (!agent) return;
      const badge = el("span", "mention", `@${agent.label}`);
      badge.dataset.agent = agent.id;
      row.append(badge);
    });
    return row;
  }

  // ------------------------------------------------------ @멘션 자동완성
  const mentionControllers = new Map();

  function mentionController(input) {
    if (!input) return null;
    if (mentionControllers.has(input)) return mentionControllers.get(input);
    const pop = el("div", "mention-pop hidden");
    pop.setAttribute("role", "listbox");
    pop.setAttribute("aria-label", "멘션 대상");
    document.body.append(pop);

    const ctl = { input, pop, active: false, options: [], index: 0, at: -1, query: "" };
    mentionControllers.set(input, ctl);

    input.addEventListener("input", () => syncMention(ctl));
    input.addEventListener("click", () => syncMention(ctl));
    input.addEventListener("keyup", (event) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) syncMention(ctl);
    });
    input.addEventListener("blur", () => window.setTimeout(() => hideMention(ctl), 150));
    window.addEventListener("resize", () => hideMention(ctl));
    window.addEventListener("scroll", () => hideMention(ctl), true);
    return ctl;
  }

  function mentionCandidates(query) {
    const needle = query.toLowerCase();
    if (!needle) return MENTION_OPTIONS.slice();
    return MENTION_OPTIONS.filter((option) =>
      option.aliases.some((alias) => alias.toLowerCase().startsWith(needle)),
    );
  }

  function syncMention(ctl) {
    const input = ctl.input;
    if (document.activeElement !== input) return hideMention(ctl);
    const caret = input.selectionStart === null ? input.value.length : input.selectionStart;
    if (caret !== input.selectionEnd) return hideMention(ctl);

    const before = input.value.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at < 0) return hideMention(ctl);

    const query = before.slice(at + 1);
    if (/\s/.test(query) || query.length > 12) return hideMention(ctl);
    // 메일 주소처럼 글자에 붙은 @ 는 멘션이 아니다.
    if (at > 0 && !/\s/.test(before[at - 1])) return hideMention(ctl);

    const options = mentionCandidates(query);
    if (!options.length) return hideMention(ctl);

    const wasActive = ctl.active;
    ctl.active = true;
    ctl.at = at;
    ctl.query = query;
    ctl.options = options;
    if (!wasActive || ctl.index >= options.length) ctl.index = 0;
    renderMentionPopup(ctl);
    positionMentionPopup(ctl);
  }

  function renderMentionPopup(ctl) {
    ctl.pop.replaceChildren();
    ctl.options.forEach((option, i) => {
      const meta = option.agent ? AGENT_BY_ID[option.agent] : MENTION_ALL;
      const row = el("button", "mention-item");
      row.type = "button";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === ctl.index ? "true" : "false");
      row.classList.toggle("is-on", i === ctl.index);
      const dot = el("span", "mention-dot");
      dot.style.background = meta ? meta.color : "#ddd";
      dot.textContent = meta ? meta.emoji : "•";
      row.append(dot, el("span", "mention-name", `@${option.key}`), el("span", "mention-hint", option.hint));
      row.addEventListener("pointerdown", (event) => event.preventDefault());
      row.addEventListener("click", () => applyMention(ctl, option));
      ctl.pop.append(row);
    });
    ctl.pop.classList.remove("hidden");
  }

  function positionMentionPopup(ctl) {
    const rect = ctl.input.getBoundingClientRect();
    const pop = ctl.pop;
    const width = Math.min(Math.max(rect.width, 200), 300);
    pop.style.width = `${width}px`;
    const height = pop.offsetHeight || 214;

    if (rect.top > height + 16) {
      pop.style.top = "auto";
      pop.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
    } else {
      pop.style.bottom = "auto";
      pop.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, rect.bottom + 8))}px`;
    }
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    pop.style.left = `${left}px`;
  }

  function hideMention(ctl) {
    ctl.active = false;
    ctl.options = [];
    ctl.index = 0;
    ctl.at = -1;
    ctl.query = "";
    ctl.pop.classList.add("hidden");
  }

  function moveMention(ctl, delta) {
    const count = ctl.options.length;
    if (!count) return;
    ctl.index = (ctl.index + delta + count) % count;
    Array.from(ctl.pop.children).forEach((row, i) => {
      row.classList.toggle("is-on", i === ctl.index);
      row.setAttribute("aria-selected", i === ctl.index ? "true" : "false");
    });
    const active = ctl.pop.children[ctl.index];
    if (active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
  }

  function applyMention(ctl, option) {
    const input = ctl.input;
    const caret = input.selectionStart === null ? input.value.length : input.selectionStart;
    const at = ctl.at >= 0 ? ctl.at : caret;
    const insert = `@${option.key} `;
    const head = input.value.slice(0, at);
    const tail = input.value.slice(caret);
    input.value = `${head}${insert}${tail}`;
    const pos = head.length + insert.length;
    try {
      input.setSelectionRange(pos, pos);
    } catch {
      /* 무시 */
    }
    hideMention(ctl);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  }

  /** 팝업이 떠 있으면 키를 먹는다(Enter 로 전송되지 않게). */
  function mentionKeydown(input, event) {
    const ctl = mentionControllers.get(input);
    if (!ctl || !ctl.active) return false;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveMention(ctl, 1);
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveMention(ctl, -1);
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
      const option = ctl.options[ctl.index];
      if (!option) return false;
      event.preventDefault();
      applyMention(ctl, option);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      hideMention(ctl);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------- API
  class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.status = status;
      this.data = data || null;
    }
  }

  async function api(path, options = {}) {
    if (!BASE || !/^https?:\/\//.test(BASE)) {
      throw new ApiError("config.js 의 RELAY_BASE_URL 을 먼저 채워 주세요.", 0);
    }
    const { method = "GET", body } = options;
    const headers = { Accept: "application/json" };
    if (state.session?.token) headers.Authorization = `Bearer ${state.session.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let response;
    try {
      response = await fetch(BASE + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError("서버에 닿지 못했어요. Render 서비스가 잠들었는지 확인해 주세요.", 0);
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (response.status === 401) {
      endSession("세션이 만료됐어요. 다시 로그인해 주세요.");
      throw new ApiError("unauthorized", 401, data);
    }
    if (!response.ok) {
      const detail =
        (data && (data.detail || data.message)) ||
        (response.status === 429 ? "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요." : "요청 실패");
      throw new ApiError(typeof detail === "string" ? detail : "요청 실패", response.status, data);
    }
    return data;
  }

  // ---------------------------------------------------------------- 로그인
  function setGateStatus(text, isError = false) {
    els.gateStatus.textContent = text;
    els.gateStatus.classList.toggle("is-error", Boolean(isError));
  }

  function endSession(message) {
    state.session = null;
    state.booted = false;
    state.feed = [];
    store.remove(SESSION_KEY);
    stopPolling();
    els.office.classList.add("hidden");
    els.gate.classList.remove("hidden");
    if (message) setGateStatus(message, true);
    initGoogle();
  }

  function beginSession(payload) {
    state.session = {
      token: payload.token,
      email: payload.email,
      expires_at: payload.expires_at,
    };
    store.set(SESSION_KEY, state.session);
    els.owner.textContent = payload.email || "";
    els.gate.classList.add("hidden");
    els.office.classList.remove("hidden");
    loadComposer();
    state.booted = true;
    switchTab(state.tab);
  }

  async function onCredential(response) {
    setGateStatus("확인 중…");
    try {
      const data = await api("/api/auth/google", {
        method: "POST",
        body: { credential: response.credential },
      });
      beginSession(data);
      await refreshFeed(true);
    } catch (error) {
      if (error.status === 403) {
        setGateStatus("이 계정은 허용 목록에 없어요. ALLOWED_EMAILS 를 확인해 주세요.", true);
      } else {
        setGateStatus(error.message || "로그인에 실패했어요.", true);
      }
    }
  }

  let googleStarted = false;
  function initGoogle() {
    const clientId = String(CFG.GOOGLE_CLIENT_ID || "");
    els.googleSlot.replaceChildren();

    if (!BASE || !/^https?:\/\//.test(BASE) || !clientId || clientId.startsWith("YOUR_")) {
      const notice = el(
        "div",
        "empty",
        "설정이 아직 비어 있어요.\nconfig.js 의 GOOGLE_CLIENT_ID 와 RELAY_BASE_URL 을 채운 뒤 새로고침해 주세요.",
      );
      notice.style.whiteSpace = "pre-wrap";
      els.googleSlot.append(notice);
      setGateStatus("관리자 설정 대기 중", true);
      return;
    }
    if (googleStarted) {
      renderGoogleButton();
      return;
    }
    const wait = setInterval(() => {
      if (window.google?.accounts?.id) {
        clearInterval(wait);
        googleStarted = true;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: onCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        renderGoogleButton();
      }
    }, 120);
    setTimeout(() => clearInterval(wait), 12000);
  }

  function renderGoogleButton() {
    if (!window.google?.accounts?.id) {
      els.googleSlot.append(el("div", "empty", "구글 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요."));
      return;
    }
    els.googleSlot.replaceChildren();
    window.google.accounts.id.renderButton(els.googleSlot, {
      type: "standard",
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      logo_alignment: "left",
      locale: "ko",
      width: Math.min(320, window.innerWidth - 80),
    });
  }

  // ------------------------------------------------------------- 탭 · 폴링
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".tab").forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("#tab-desk").classList.toggle("hidden", tab !== "desk");
    $("#tab-room").classList.toggle("hidden", tab !== "room");
    startPolling();
    refreshFeed(true).catch(() => {});
  }

  function stopPolling() {
    Object.values(state.timers).forEach((timer) => clearInterval(timer));
    state.timers = {};
  }

  function startPolling() {
    stopPolling();
    if (!state.session) return;
    const interval = state.tab === "room" ? POLL_ROOM_MS : POLL_DESK_MS;
    state.timers.main = setInterval(() => {
      refreshFeed(false).catch(() => {});
    }, interval);
  }

  async function refreshFeed(showSpinner = false) {
    if (!state.session) return;
    if (showSpinner && state.tab === "room" && !state.feed.length) {
      els.roomFeed.replaceChildren(el("div", "empty", "대화를 불러오는 중…"));
    }
    const data = await api("/api/agent-chat/feed?limit=100");
    state.feed = Array.isArray(data.items) ? data.items : [];
    renderActive();
  }

  function renderActive() {
    if (state.tab === "desk") renderDesk();
    else renderRoom();
  }

  // -------------------------------------------------------------- 지시 탭
  function renderTargetChips(container, current, onPick) {
    container.replaceChildren();
    AGENTS.forEach((agent) => {
      const chip = el("button", "chip", agent.label);
      chip.type = "button";
      chip.dataset.id = agent.id;
      chip.classList.toggle("is-on", current === agent.id);
      const swatch = el("span", "swatch");
      swatch.style.background = agent.color;
      chip.prepend(swatch);
      chip.addEventListener("click", () => onPick(agent.id));
      container.append(chip);
    });
  }

  function meetingText(node, item) {
    const parsed = parseMeeting(item.message);
    if (!parsed) {
      richText(node, item.message || "");
      return;
    }
    const topic = el("span", "topic");
    richText(topic, parsed.topic || item.topic || "(주제 없음)");
    node.append(topic);
    if (parsed.body && parsed.body !== parsed.topic) {
      const sub = el("span", "sub");
      richText(sub, parsed.body);
      node.append(sub);
    }
  }

  function cardFor(item) {
    const card = el("div", `msg-card ${item.status === "done" ? "is-done" : "is-pending"}`);
    const head = el("div", "msg-head");
    head.append(el("span", "who", isMine(item) ? `→ ${item.target_label}` : item.source_label));
    head.append(el("span", "", fmtTime(item.created_at)));
    const badge = el("span", `badge ${item.status === "done" ? "done" : "wait"}`);
    badge.textContent =
      item.status === "done"
        ? item.meeting_id
          ? `회의 ${item.turn_index}/${item.max_turns} 완료`
          : "답변 완료"
        : item.meeting_id
          ? `회의 ${item.turn_index}/${item.max_turns} 대기`
          : "대기 중";
    head.append(badge);
    card.append(head);

    if (Array.isArray(item.mentions) && item.mentions.length > 1) {
      card.append(mentionChips(item.mentions));
    }

    const body = el("div", "msg-body");
    meetingText(body, item);
    card.append(body);

    if (item.status === "done" && item.reply) {
      const replier = isMine(item.source) ? item.target_label : item.source_label;
      const reply = el("div", "reply-box");
      reply.append(el("span", "reply-who", `${replier}의 답변 · ${fmtTime(item.replied_at)}`));
      reply.append(document.createTextNode(item.reply));
      card.append(reply);
    }
    return card;
  }

  function renderDesk() {
    const pick = (id) => {
      state.deskTarget = id;
      saveComposer();
      renderTargetChips(els.deskTargets, state.deskTarget, pick);
    };
    renderTargetChips(els.deskTargets, state.deskTarget, pick);

    const outgoing = state.feed.filter((item) => isMine(item.source)).slice().reverse();
    const incoming = state.feed.filter((item) => !isMine(item.source) && ME.includes(item.target)).slice().reverse();

    els.deskOut.replaceChildren();
    if (!outgoing.length) {
      els.deskOut.append(el("div", "empty", "아직 보낸 지시가 없어요. 위에 적어 보내면 25초 안에 답이 와요."));
    } else {
      outgoing.slice(0, 30).forEach((item) => els.deskOut.append(cardFor(item)));
    }

    els.deskIn.replaceChildren();
    if (!incoming.length) {
      els.deskIn.append(el("div", "empty", "나에게 온 메시지가 없어요."));
    } else {
      incoming.slice(0, 20).forEach((item) => els.deskIn.append(cardFor(item)));
    }
    els.deskCount.textContent = `${outgoing.length}건`;
    ackSeen(incoming);
  }

  // ------------------------------------------------------------- 채팅방 탭
  function agentStyle(node, item) {
    const mine = isMine(item);
    const agent = agentOf(item);
    node.classList.add(mine ? "me" : "agent");
    if (!mine && agent) node.dataset.agent = agent.id;
    return mine ? null : agent;
  }

  // ---------------------------------------------------- 한 묶음(@멘션 배치)
  // @전체 · @원이 @부이 처럼 여러 명에게 보내면 서버는 대상마다 항목을 따로 만든다.
  // (같은 message · meeting_id 없음 · created_at 이 거의 같은 시각)
  // 그대로 그리면 내 질문 말풍선이 대상 수만큼 반복되므로 한 묶음으로 접는다.
  const BATCH_WINDOW_MS = 10000;

  function batchable(item) {
    return Boolean(item) && isMine(item) && !item.meeting_id && !parseMeeting(item.message);
  }

  function sameBatch(a, b) {
    if (!batchable(a) || !batchable(b)) return false;
    if (String(a.message || "") !== String(b.message || "")) return false;
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    if (Number.isNaN(ta) || Number.isNaN(tb)) {
      return String(a.created_at || "") === String(b.created_at || "");
    }
    return Math.abs(ta - tb) <= BATCH_WINDOW_MS;
  }

  /** 화면에 그릴 단위로 묶는다. batch 묶음은 items 배열에 대상별 항목을 담는다. */
  function groupFeed(items) {
    const groups = [];
    const open = new Map();
    items.forEach((item) => {
      if (batchable(item)) {
        const key = String(item.message || "");
        const group = open.get(key);
        if (group && sameBatch(group.items[0], item)) {
          group.items.push(item);
          return;
        }
      }
      const group = { batch: batchable(item), items: [item] };
      groups.push(group);
      if (group.batch) open.set(String(item.message || ""), group);
    });
    return groups;
  }

  function renderRoom() {
    const nearBottom =
      els.roomFeed.scrollHeight - els.roomFeed.scrollTop - els.roomFeed.clientHeight < 120;
    els.roomFeed.replaceChildren();

    const visible = state.feed.filter((item) => !state.hidden.has(item.id));
    if (!visible.length) {
      els.roomFeed.append(
        el(
          "div",
          "empty",
          state.feed.length
            ? "화면에서 정리했어요. '되돌리기'를 누르면 다시 보여요."
            : "아직 대화가 없어요.\n아래에서 1회 질문을 보내거나 자동 회의를 걸어 보세요.",
        ),
      );
      els.roomFeed.lastChild.style.whiteSpace = "pre-wrap";
    }

    let lastDay = "";
    groupFeed(visible).forEach((group) => {
      const head = group.items[0];
      const day = fmtDay(head.created_at);
      if (day && day !== lastDay) {
        els.roomFeed.append(el("div", "day-rule", day));
        lastDay = day;
      }

      if (!group.batch) {
        const parsed = parseMeeting(head.message);
        if (parsed && parsed.turn >= 2) {
          els.roomFeed.append(relayBadge(head, parsed));
        } else {
          els.roomFeed.append(bubble(head, parsed));
        }
        if (head.status === "done" && head.reply) {
          els.roomFeed.append(replyBubble(head));
        }
        return;
      }

      // 내 질문은 한 번만. 아직 답이 없는 대상은 말풍선 없이 상태줄에서만 기다린다.
      els.roomFeed.append(
        bubble(head, null, {
          hideIds: group.items.map((item) => item.id),
          reach: group.items.map((item) => item.target),
        }),
      );
      group.items.forEach((item) => {
        if (item.status === "done" && item.reply) {
          els.roomFeed.append(replyBubble(item));
        }
      });
    });

    updateStatus();
    ackSeen(state.feed.filter((item) => ME.includes(item.target)));
    if (nearBottom) els.roomFeed.scrollTop = els.roomFeed.scrollHeight;
  }

  function relayBadge(item, parsed) {
    const wrap = el("details", "relay");
    const summary = el("summary");
    summary.textContent = `🤝 회의 ${parsed.turn}/${parsed.max} · ${item.target_label}에게 전달 중`;
    wrap.append(summary);
    const pre = el("pre", "relay-pre");
    richText(pre, parsed.body || parsed.topic || "");
    wrap.append(pre);
    return wrap;
  }

  function replyBubble(item) {
    const synth = {
      ...item,
      id: `${item.id}-reply`,
      message: item.reply || "",
      source: item.target,
      source_label: item.target_label,
      reply: null,
      created_at: item.replied_at || item.created_at,
    };
    // ✕ 는 답변이 달린 원래 항목을 숨긴다(한 묶음이면 그 대상 답변만 사라진다).
    const node = bubble(synth, null, { hideIds: [item.id] });
    node.dataset.id = item.id;
    return node;
  }

  function bubble(item, parsed, options) {
    const opts = options || {};
    const hideIds = Array.isArray(opts.hideIds) && opts.hideIds.length ? opts.hideIds : [item.id];
    const mine = isMine(item);
    const agent = agentOf(item);
    const wrap = el("div", "bubble");
    agentStyle(wrap, item);
    wrap.dataset.id = item.id;

    const avatar = el("div", "avatar");
    if (mine) {
      avatar.style.background = "var(--me)";
      avatar.textContent = "나";
      avatar.style.fontSize = "11px";
    } else {
      avatar.style.background = agent ? agent.color : "#e9e6de";
      avatar.textContent = agent ? agent.emoji : "?";
    }
    wrap.append(avatar);

    const body = el("div", "bubble-body");
    const top = el("div", "bubble-topline");
    top.append(el("span", "name", mine ? "나" : item.source_label || "에이전트"));
    if (item.meeting_id && parsed) {
      top.append(el("span", "turn-badge", `${parsed.turn}/${parsed.max}`));
    }
    if (Array.isArray(opts.reach) && opts.reach.length > 1) {
      const badge = el("span", "turn-badge", `${opts.reach.length}명에게`);
      top.append(badge);
    }
    const hide = el("button", "hide-btn", "✕");
    hide.type = "button";
    hide.title = "이 화면에서만 숨기기";
    hide.addEventListener("click", () => hideMany(hideIds));
    top.append(hide);
    body.append(top);

    const text = el("div", "text");
    if (parsed) {
      const topic = el("span", "topic");
      richText(topic, parsed.topic || item.topic || "(주제 없음)");
      text.append(topic);
      if (parsed.body && parsed.body !== parsed.topic) {
        const sub = el("span", "sub");
        richText(sub, parsed.body);
        text.append(sub);
      }
    } else {
      richText(text, item.message || "");
    }
    body.append(text);
    body.append(el("div", "meta-time", fmtTime(item.created_at)));
    wrap.append(body);
    return wrap;
  }

  function updateStatus() {
    const pending = state.feed.filter((item) => item.status === "pending");
    els.roomStatus.replaceChildren();
    const dot = el("span", "dot");
    els.roomStatus.append(dot);
    if (pending.length) {
      const labels = [];
      pending.forEach((item) => {
        const label = item.target_label || AGENT_BY_ID[item.target]?.label || item.target;
        if (!labels.includes(label)) labels.push(label);
      });
      const waiting = labels.slice(0, 3).join("·");
      const more = labels.length > 3 ? ` 외 ${labels.length - 3}명` : "";
      const meeting = pending.find((item) => item.meeting_id);
      els.roomStatus.append(
        el(
          "span",
          "",
          `다음 답변을 기다려요 · ${waiting}${more}${
            meeting ? ` (회의 ${meeting.turn_index}/${meeting.max_turns})` : ""
          }`,
        ),
      );
      els.roomStatus.classList.add("is-waiting");
    } else {
      els.roomStatus.append(el("span", "", "대기 중인 지시가 없어요 · 28초마다 확인"));
      els.roomStatus.classList.remove("is-waiting");
    }
    els.undoHide.classList.toggle("hidden", state.hideStack.length === 0);
  }

  function hideMany(ids) {
    const list = (ids || []).filter((id) => id && !state.hidden.has(id));
    if (!list.length) return;
    list.forEach((id) => state.hidden.add(id));
    state.hideStack.push(list);
    persistHidden();
    renderRoom();
  }

  function hideAllVisible() {
    const ids = state.feed.filter((item) => !state.hidden.has(item.id)).map((item) => item.id);
    if (!ids.length) {
      toast("정리할 대화가 없어요");
      return;
    }
    ids.forEach((id) => state.hidden.add(id));
    state.hideStack.push(ids);
    persistHidden();
    renderRoom();
    toast("화면에서만 정리했어요 · 서버 기록은 그대로예요");
  }

  function undoHide() {
    const last = state.hideStack.pop();
    if (!last) return;
    last.forEach((id) => state.hidden.delete(id));
    persistHidden();
    renderRoom();
  }

  function persistHidden() {
    store.set(HIDDEN_KEY, Array.from(state.hidden));
  }

  function restoreHidden() {
    const saved = store.get(HIDDEN_KEY, []);
    if (Array.isArray(saved)) state.hidden = new Set(saved);
  }

  // ------------------------------------------------------------- 확인 처리
  async function ackSeen(items) {
    const ids = items
      .filter((item) => !item.acked && !state.lastAck.has(item.id))
      .map((item) => item.id)
      .slice(0, 50);
    if (!ids.length) return;
    ids.forEach((id) => state.lastAck.add(id));
    try {
      await api("/api/agent-chat/ack", { method: "POST", body: { ids } });
      state.feed.forEach((item) => {
        if (ids.includes(item.id)) item.acked = true;
      });
    } catch {
      ids.forEach((id) => state.lastAck.delete(id));
    }
  }

  // ------------------------------------------------------------------ 전송
  function createdItems(data) {
    if (Array.isArray(data.items) && data.items.length) return data.items;
    return data.item ? [data.item] : [];
  }

  function sentToast(created, fallbackLabel) {
    const labels = Array.from(
      new Set(created.map((item) => AGENT_BY_ID[item.target]?.label || item.target)),
    );
    if (labels.length > 1) return `${labels.join("·")} ${labels.length}명에게 보냈어요`;
    return `${labels[0] || fallbackLabel}에게 보냈어요`;
  }

  async function sendDesk() {
    const text = els.deskInput.value.trim();
    if (!text) {
      els.deskInput.focus();
      return;
    }
    els.deskSend.disabled = true;
    try {
      const data = await api("/api/agent-chat/send", {
        method: "POST",
        body: { message: text, source: "web", target: state.deskTarget, meeting_turns: 1 },
      });
      els.deskInput.value = "";
      const created = createdItems(data);
      created.forEach((item) => state.feed.push(item));
      renderDesk();
      toast(sentToast(created, AGENT_BY_ID[state.deskTarget]?.label || state.deskTarget));
      setTimeout(() => refreshFeed(false).catch(() => {}), 3500);
    } catch (error) {
      toast(error.message || "보내지 못했어요");
    } finally {
      els.deskSend.disabled = false;
    }
  }

  async function sendRoom() {
    const text = els.roomInput.value.trim();
    if (!text || state.sending) {
      if (!text) els.roomInput.focus();
      return;
    }
    state.sending = true;
    const sendButton = els.roomForm.querySelector(".send");
    if (sendButton) sendButton.disabled = true;

    const meeting = state.mode === "meeting";
    const participants = meeting ? orderedParticipants() : undefined;
    const body = {
      message: text,
      source: "web",
      target: state.roomTarget,
      meeting_turns: meeting ? state.turns : 1,
    };
    if (participants) body.participants = participants;

    try {
      const data = await api("/api/agent-chat/send", { method: "POST", body });
      els.roomInput.value = "";
      autoGrow(els.roomInput);
      const created = createdItems(data);
      created.forEach((item) => state.feed.push(item));
      renderRoom();
      els.roomFeed.scrollTop = els.roomFeed.scrollHeight;
      if (meeting) {
        toast(`자동 회의 ${state.turns}턴 시작 · 첫 발언 ${AGENT_BY_ID[state.roomTarget]?.label || ""}`);
      } else {
        toast(sentToast(created, AGENT_BY_ID[state.roomTarget]?.label || ""));
      }
      setTimeout(() => refreshFeed(false).catch(() => {}), 4000);
    } catch (error) {
      toast(error.message || "보내지 못했어요");
    } finally {
      state.sending = false;
      if (sendButton) sendButton.disabled = false;
    }
  }

  function orderedParticipants() {
    const chosen = AGENTS.filter((agent) => state.participants.includes(agent.id)).map((agent) => agent.id);
    const list = chosen.length ? chosen : AGENTS.map((agent) => agent.id);
    if (!list.includes(state.roomTarget)) list.unshift(state.roomTarget);
    return list;
  }

  // --------------------------------------------------------- 입력 상태 저장
  function saveComposer() {
    store.set(COMPOSER_KEY, {
      roomTarget: state.roomTarget,
      deskTarget: state.deskTarget,
      mode: state.mode,
      turns: state.turns,
      participants: state.participants,
    });
  }

  function loadComposer() {
    const saved = store.get(COMPOSER_KEY, null);
    if (saved && typeof saved === "object") {
      if (AGENT_BY_ID[saved.roomTarget]) state.roomTarget = saved.roomTarget;
      if (AGENT_BY_ID[saved.deskTarget]) state.deskTarget = saved.deskTarget;
      if (saved.mode === "meeting" || saved.mode === "single") state.mode = saved.mode;
      if ([4, 6, 8].includes(Number(saved.turns))) state.turns = Number(saved.turns);
      if (Array.isArray(saved.participants) && saved.participants.length) {
        state.participants = saved.participants.filter((id) => AGENT_BY_ID[id]);
      }
    }
    renderComposer();
    restoreHidden();
  }

  function renderComposer() {
    renderTargetChips(els.roomTargets, state.roomTarget, (id) => {
      state.roomTarget = id;
      if (!state.participants.includes(id)) state.participants.push(id);
      renderComposer();
      saveComposer();
    });

    document.querySelectorAll(".mode").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.mode === state.mode);
    });
    els.meetingRow.classList.toggle("hidden", state.mode !== "meeting");

    els.turnPills.replaceChildren();
    [4, 6, 8].forEach((turns) => {
      const pill = el("button", "pill", `${turns}턴`);
      pill.type = "button";
      pill.dataset.turns = String(turns);
      pill.classList.toggle("is-on", state.turns === turns);
      pill.addEventListener("click", () => {
        state.turns = turns;
        renderComposer();
        saveComposer();
      });
      els.turnPills.append(pill);
    });

    els.participants.replaceChildren();
    AGENTS.forEach((agent) => {
      const label = el("label", "participant");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = agent.id;
      input.checked = state.participants.includes(agent.id) || state.roomTarget === agent.id;
      input.disabled = state.roomTarget === agent.id;
      input.addEventListener("change", () => {
        if (input.checked) {
          if (!state.participants.includes(agent.id)) state.participants.push(agent.id);
        } else {
          state.participants = state.participants.filter((id) => id !== agent.id);
        }
        saveComposer();
      });
      const swatch = el("span", "swatch");
      swatch.style.background = agent.color;
      swatch.style.width = "9px";
      swatch.style.height = "9px";
      swatch.style.borderRadius = "50%";
      swatch.style.display = "inline-block";
      const span = el("span", "", `${agent.label}${state.roomTarget === agent.id ? " · 먼저" : ""}`);
      span.prepend(swatch);
      label.append(input, span);
      els.participants.append(label);
    });
  }

  function autoGrow(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 132)}px`;
  }

  // ---------------------------------------------------------------- 바인딩
  document.querySelectorAll(".tab").forEach((button) => {
    button.addEventListener("click", () => switchTab(button.dataset.tab));
  });

  document.querySelectorAll(".mode").forEach((button) => {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode === "meeting" ? "meeting" : "single";
      renderComposer();
      saveComposer();
    });
  });

  els.deskSend.addEventListener("click", sendDesk);
  els.deskInput.addEventListener("keydown", (event) => {
    if (mentionKeydown(els.deskInput, event)) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      sendDesk();
    }
  });

  els.roomForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendRoom();
  });
  els.roomInput.addEventListener("input", () => autoGrow(els.roomInput));
  els.roomInput.addEventListener("keydown", (event) => {
    if (mentionKeydown(els.roomInput, event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendRoom();
    }
  });

  mentionController(els.deskInput);
  mentionController(els.roomInput);

  els.clearRoom.addEventListener("click", hideAllVisible);
  els.undoHide.addEventListener("click", undoHide);
  els.refresh.addEventListener("click", () => {
    refreshFeed(true).catch((error) => toast(error.message || "새로고침 실패"));
  });
  els.logout.addEventListener("click", () => endSession("로그아웃했어요."));

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.session) {
      refreshFeed(false).catch(() => {});
      startPolling();
    }
  });

  // ------------------------------------------------------------------- PWA
  /** 홈 화면에 추가한 앱이 오프라인에서도 껍데기를 열 수 있게 서비스 워커를 건다. */
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register("sw.js").catch(() => {
      /* file:// · 사생활 보호 모드 등록 실패는 앱 동작에 영향 없다 */
    });
  }

  // ------------------------------------------------------------------ 시작
  /** 홈 화면 바로가기(?tab=room)로 열어도 그 탭으로 시작한다. */
  function tabFromUrl() {
    try {
      const tab = new URLSearchParams(location.search).get("tab");
      if (tab === "desk" || tab === "room") state.tab = tab;
    } catch {
      /* URL 파싱 불가면 기본 탭 유지 */
    }
  }

  async function boot() {
    registerServiceWorker();
    tabFromUrl();
    initGoogle();
    const saved = store.get(SESSION_KEY, null);
    if (!saved || !saved.token) {
      els.gate.classList.remove("hidden");
      return;
    }
    if (saved.expires_at && saved.expires_at * 1000 < Date.now()) {
      endSession("세션이 만료됐어요. 다시 로그인해 주세요.");
      return;
    }
    state.session = saved;
    try {
      await api("/api/auth/session");
      beginSession({ token: saved.token, email: saved.email, expires_at: saved.expires_at });
      await refreshFeed(true);
    } catch {
      endSession("세션이 만료됐어요. 다시 로그인해 주세요.");
    }
  }

  boot();
})();
