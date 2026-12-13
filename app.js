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
    // 구간 캡처: rows 는 화면에 그린 말풍선 순서 그대로의 설명
    capture: { active: false, rows: [], sel: { start: null, end: null } },
    // 보내기 전 첨부(올리는 중인 파일 포함)
    attachments: { room: [], desk: [] },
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
    captureBtn: $("#capture-btn"),
    captureBar: $("#capture-bar"),
    captureStep: $("#capture-step"),
    captureClear: $("#capture-clear"),
    captureCancel: $("#capture-cancel"),
    captureDock: $("#capture-dock"),
    captureCount: $("#capture-count"),
    captureSave: $("#capture-save"),
    captureShare: $("#capture-share"),
    capturePreview: $("#capture-preview"),
    capturePreviewImg: $("#capture-preview-img"),
    capturePreviewMeta: $("#capture-preview-meta"),
    captureGallery: $("#capture-gallery"),
    capturePreviewShare: $("#capture-preview-share"),
    capturePreviewClose: $("#capture-preview-close"),
    roomAttach: $("#room-attach"),
    roomFile: $("#room-file"),
    roomPreview: $("#room-attach-preview"),
    deskAttach: $("#desk-attach"),
    deskFile: $("#desk-file"),
    deskPreview: $("#desk-attach-preview"),
    lightbox: $("#lightbox"),
    lightboxImg: $("#lightbox-img"),
    lightboxClose: $("#lightbox-close"),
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

/* @copy:start */
  // ── 말풍선 꾹 눌러 복사 (카톡식) ──
  // 450ms 누르고 있으면 말풍선 본문만 클립보드로. 움직이면 취소되고, 버튼·링크 위에서는 동작하지 않는다.
  // 웹 앱(app.js)과 미니앱(index.html)이 이 블록을 바이트까지 똑같이 품는다 — test_copy.py 가 확인한다.
  const COPYPRESS = (function () {
    const HOLD_MS = 450;
    const MOVE_PX = 10;

    /** 복사할 본문. 렌더할 때 data-copy 로 넣어 둔 순수 메시지 텍스트를 먼저 쓴다. */
    function textOf(node) {
      if (!node) return "";
      const data = node.dataset || {};
      const raw = data.copy === undefined || data.copy === null ? node.textContent || "" : data.copy;
      return String(raw).replace(/^\s+|\s+$/g, "");
    }

    /** 누른 곳이 버튼·링크·입력·영상이면 복사 대상이 아니다(원래 동작을 살린다). */
    function interactive(node, stop) {
      let cur = node;
      while (cur && cur !== stop) {
        const tag = String(cur.tagName || "").toUpperCase();
        if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO" || tag === "AUDIO") return true;
        cur = cur.parentNode;
      }
      return false;
    }

    /** 클립보드 API 가 없거나 막혔을 때: 숨은 textarea + execCommand */
    function legacy(text) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "-1000px";
        area.style.opacity = "0";
        if (typeof area.select === "function") area.select();
        if (typeof area.setSelectionRange === "function") area.setSelectionRange(0, text.length);
        document.body.appendChild(area);
        const done = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
        document.body.removeChild(area);
        return Boolean(done);
      } catch (_) { return false; }
    }

    function write(text) {
      const nav = typeof navigator !== "undefined" ? navigator : null;
      const clip = nav ? nav.clipboard : null;
      if (!clip || typeof clip.writeText !== "function") return Promise.resolve(legacy(text));
      let pending;
      try { pending = clip.writeText(text); } catch (_) { return Promise.resolve(legacy(text)); }
      return Promise.resolve(pending).then(
        function () { return true; },
        function () { return legacy(text); }
      );
    }

    /** 지금 바로 복사 — 길게 누르기·복사 버튼이 같이 쓴다. */
    function copy(node, options) {
      const opts = options || {};
      const text = textOf(node);
      if (!text) return Promise.resolve(false);
      try {
        const nav = typeof navigator !== "undefined" ? navigator : null;
        if (nav && typeof nav.vibrate === "function") nav.vibrate(15);
      } catch (_) { /* 진동 없는 기기 */ }
      return write(text).then(function (ok) {
        if (typeof opts.onCopy === "function") opts.onCopy(text, ok);
        return ok;
      });
    }

    function attach(node, options) {
      if (!node || node.__copyBound) return false;
      node.__copyBound = true;
      const opts = options || {};
      const allowed = typeof opts.enabled === "function" ? opts.enabled : function () { return true; };
      let timer = null;
      let press = null;

      function settle() {
        if (timer !== null) {
          if (typeof clearTimeout === "function") clearTimeout(timer);
          timer = null;
        }
        if (press) {
          press.done = true;
          press = null;
        }
        node.classList.remove("is-pressing");
      }

      function onDown(event) {
        if (press) return;
        if (!allowed()) return;
        if (event && typeof event.button === "number" && event.button > 0) return;
        if (interactive(event && event.target, node)) return;
        const me = {
          x: Number(event && event.clientX) || 0,
          y: Number(event && event.clientY) || 0,
          done: false,
        };
        press = me;
        // 터치는 브라우저가 대상 요소에 알아서 묶어 두므로(implicit capture) pointermove 가 계속 이 노드로 온다.
        node.classList.add("is-pressing");
        timer = setTimeout(function () {
          timer = null;
          if (me.done) return;
          me.done = true;
          press = null;
          node.classList.remove("is-pressing");
          if (!textOf(node)) return;
          node.classList.add("is-copied");
          setTimeout(function () { node.classList.remove("is-copied"); }, 700);
          copy(node, opts);
        }, HOLD_MS);
      }

      function onMove(event) {
        if (!press) return;
        const dx = (Number(event && event.clientX) || 0) - press.x;
        const dy = (Number(event && event.clientY) || 0) - press.y;
        if (dx * dx + dy * dy > MOVE_PX * MOVE_PX) settle();
      }

      node.addEventListener("pointerdown", onDown);
      node.addEventListener("pointermove", onMove);
      node.addEventListener("pointerup", settle);
      node.addEventListener("pointercancel", settle);
      node.addEventListener("pointerleave", settle);
      return true;
    }

    return { attach: attach, copy: copy, textOf: textOf, HOLD_MS: HOLD_MS, MOVE_PX: MOVE_PX };
  })();
/* @copy:end */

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
    if (state.capture.active) {
      state.capture.active = false;
      state.capture.sel = CAPTURE.select.empty();
    }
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
    // 구간을 고르는 동안에는 화면을 갈아엎지 않는다(고른 구간이 풀리지 않게).
    if (state.capture.active) return;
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
      richText(node, displayText(item.message));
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

    if (Array.isArray(item.attachments) && item.attachments.length) {
      card.append(attachmentsView(item.attachments));
    }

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

/* @capture:start */
// ──────────────────────────────  말풍선 캡처  ──────────────────────────────
// 바깥 라이브러리(html2canvas 같은 CDN)는 이 화면에서 못 불러온다.
// 그래서 말풍선을 Canvas 2D 로 직접 그려 PNG 한 장으로 만든다.
// rows: [{kind:"row"|"note", mine, agentId, who, badge, emoji, time, text, attachments, day}]
const CAPTURE = (() => {
  const W = 420;                                   // 그림의 CSS 폭
  const PAD = 22;
  const AVATAR = 30;
  const GAP = 9;
  const BUBBLE_MAX = W - PAD * 2 - AVATAR - GAP;
  const LINE = 21;
  const BUBBLE_PX = 13;
  const BUBBLE_PY = 11;
  const RADIUS = 14;
  const WHO_H = 16;
  const TIME_H = 15;
  const CHIP_H = 26;                               // 첨부 배지 한 줄
  const ROW_GAP = 10;                              // 말풍선 사이 숨통
  const HEADER_H = 88;
  const DAY_H = 36;
  const NOTE_H = 30;
  const FOOTER = 26;
  const MAX_HEIGHT = 9000;                         // 캔버스 한계 보호

  const FONT_FAMILY = 'Pretendard, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const F = {
    title: '400 20px Jua, ' + FONT_FAMILY,
    sub: '500 11.5px ' + FONT_FAMILY,
    body: '500 14.5px ' + FONT_FAMILY,
    who: '700 11.5px ' + FONT_FAMILY,
    time: '500 10.5px ' + FONT_FAMILY,
    day: '700 11.5px ' + FONT_FAMILY,
    chip: '600 11px ' + FONT_FAMILY,
    avatar: '500 15px "Apple Color Emoji", "Noto Color Emoji", ' + FONT_FAMILY,
  };

  /** maxWidth 안에 들어가도록 글을 줄로 나눈다. 공백에서 끊고, 한 단어가 넘치면 글자 단위로. */
  function wrapText(text, maxWidth, measure) {
    const source = String(text === undefined || text === null ? "" : text).replace(/\r/g, "");
    const out = [];
    source.split("\n").forEach((para) => {
      if (!para) { out.push(""); return; }
      let line = "";
      para.split(" ").forEach((word, index) => {
        const candidate = index === 0 || !line ? word : line + " " + word;
        if (measure(candidate) <= maxWidth) { line = candidate; return; }
        if (line) { out.push(line); line = ""; }
        let chunk = "";
        for (const ch of word) {
          if (chunk && measure(chunk + ch) > maxWidth) { out.push(chunk); chunk = ""; }
          chunk += ch;
        }
        line = chunk;
      });
      if (line) out.push(line);
    });
    return out.length ? out : [""];
  }

  /** 첨부 요약 — "📎 사진 2 · 영상 1". 그림 안에서는 파일을 그릴 수 없어 배지로만 알린다. */
  function attachmentLabel(list) {
    const counts = { image: 0, video: 0, file: 0 };
    (list || []).forEach((item) => {
      const raw = String((item && (item.kind || item.mime)) || "").toLowerCase();
      if (raw.indexOf("video") === 0) counts.video += 1;
      else if (raw.indexOf("image") === 0) counts.image += 1;
      else counts.file += 1;
    });
    const parts = [];
    if (counts.image) parts.push("사진 " + counts.image);
    if (counts.video) parts.push("영상 " + counts.video);
    if (counts.file) parts.push("파일 " + counts.file);
    return parts.length ? "📎 " + parts.join(" · ") : "";
  }

  /** 말풍선 하나 — 줄바꿈된 줄과 말풍선 크기, 행 높이를 정한다. */
  function rowBlock(base, adapter) {
    const inner = BUBBLE_MAX - BUBBLE_PX * 2;
    const text = String(base.text === undefined || base.text === null ? "" : base.text);
    const lines = wrapText(text, inner, (value) => adapter.measure(value, F.body));
    let widest = 0;
    lines.forEach((line) => {
      const width = adapter.measure(line || " ", F.body);
      if (width > widest) widest = width;
    });
    const chip = attachmentLabel(base.attachments);
    const chipW = chip ? Math.min(inner, Math.ceil(adapter.measure(chip, F.chip)) + 20) : 0;
    const bubbleW = Math.min(BUBBLE_MAX, Math.max(64, Math.ceil(Math.max(widest, chipW)) + BUBBLE_PX * 2));
    const textH = Math.max(LINE, lines.length * LINE);
    const bubbleH = textH + BUBBLE_PY * 2 + (chip ? CHIP_H : 0);
    return {
      kind: "row",
      mine: Boolean(base.mine),
      agentId: base.agentId || "unknown",
      emoji: base.emoji || "?",
      whoText: base.badge ? base.who + " · " + base.badge : base.who,
      time: base.time || "",
      lines,
      chip,
      chipW,
      textH,
      bubbleW,
      bubbleH,
      h: WHO_H + 3 + bubbleH + 3 + TIME_H + ROW_GAP,
    };
  }

  /** 고른 말풍선(rows)을 그림 블록 목록으로 바꾼다. 날짜가 바뀌면 날짜 알약을 넣는다. */
  function buildBlocks(rows, adapter) {
    const blocks = [];
    let lastDay = "";
    (rows || []).forEach((row) => {
      if (!row) return;
      const day = row.day || "";
      if (day && day !== lastDay) {
        blocks.push({ kind: "day", text: day, h: DAY_H });
        lastDay = day;
      }
      if (row.kind === "note") {
        blocks.push({ kind: "note", text: row.text || "", h: NOTE_H });
        return;
      }
      blocks.push(rowBlock(row, adapter));
    });
    return blocks;
  }

  /** 머리말을 붙이고 y 좌표를 매긴다. 너무 길면 앞부분을 잘라 낸다. */
  function layout(rows, adapter) {
    const blocks = buildBlocks(rows, adapter);
    blocks.unshift({
      kind: "header",
      h: HEADER_H,
      title: adapter.title || "AI 비서실",
      subtitle: adapter.subtitle || "",
      meta: adapter.meta || "",
    });

    const total = () => blocks.reduce((sum, block) => sum + block.h, 0);
    let cut = 0;
    while (total() + FOOTER > MAX_HEIGHT && blocks.length > 2) {
      blocks.splice(1, 1);
      cut += 1;
    }
    if (cut) blocks.splice(1, 0, { kind: "note", h: NOTE_H, text: "앞부분은 길이 때문에 잘라냈어요" });

    let y = 0;
    blocks.forEach((block) => { block.y = y; y += block.h; });
    return { width: W, height: y + FOOTER, blocks, scale: 2 };
  }

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
  }

  function colorOf(theme, id) {
    const map = {
      pickle: [theme.pickle, theme.pickleInk],
      pickle2: [theme.pickle2, theme.pickle2Ink],
      muse: [theme.muse, theme.museInk],
      vooy: [theme.vooy, theme.vooyInk],
      all: [theme.all, theme.allInk],
    };
    if (id === "me") return [theme.me, theme.meInk];
    return map[id] || [theme.card, theme.ink];
  }

  /** 블록을 실제로 그린다. ctx 는 model.scale 배로 확대된 상태로 둔다. */
  function draw(ctx, model, theme) {
    const scale = model.scale || 1;
    ctx.save();
    ctx.scale(scale, scale);
    ctx.fillStyle = theme.panel;
    ctx.fillRect(0, 0, model.width, model.height);

    model.blocks.forEach((block) => {
      if (block.kind === "header") {
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ctx.font = F.title;
        ctx.fillStyle = theme.ink;
        ctx.fillText(block.title, PAD, block.y + 34);
        ctx.font = F.sub;
        ctx.fillStyle = theme.muted;
        ctx.fillText(block.subtitle, PAD, block.y + 56);
        if (block.meta) ctx.fillText(block.meta, PAD, block.y + 73);
        ctx.strokeStyle = theme.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD, block.y + block.h - 1);
        ctx.lineTo(model.width - PAD, block.y + block.h - 1);
        ctx.stroke();
        return;
      }

      if (block.kind === "day") {
        ctx.font = F.day;
        const width = Math.min(model.width - PAD * 2, ctx.measureText(block.text).width + 26);
        const x = (model.width - width) / 2;
        const y = block.y + 7;
        roundRect(ctx, x, y, width, 22, 11);
        ctx.fillStyle = theme.card;
        ctx.fill();
        ctx.strokeStyle = theme.line;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = theme.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(block.text, model.width / 2, y + 11.5);
        return;
      }

      if (block.kind === "note") {
        ctx.font = F.sub;
        const width = Math.min(model.width - PAD * 2, ctx.measureText(block.text).width + 24);
        const x = (model.width - width) / 2;
        const y = block.y + 5;
        roundRect(ctx, x, y, width, 20, 10);
        ctx.fillStyle = theme.card;
        ctx.fill();
        ctx.fillStyle = theme.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(block.text, model.width / 2, y + 10.5);
        return;
      }

      if (block.kind === "row") {
        const mine = Boolean(block.mine);
        const colors = colorOf(theme, mine ? "me" : block.agentId);
        const bubbleX = mine ? model.width - PAD - block.bubbleW : PAD + AVATAR + GAP;
        const avatarX = mine ? model.width - PAD - AVATAR : PAD;
        const bubbleY = block.y + WHO_H + 3;
        const centerY = bubbleY + Math.min(block.bubbleH / 2, 19);

        ctx.beginPath();
        ctx.arc(avatarX + AVATAR / 2, centerY, AVATAR / 2, 0, Math.PI * 2);
        ctx.fillStyle = colors[0];
        ctx.fill();
        ctx.font = F.avatar;
        ctx.fillStyle = colors[1];
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(block.emoji, avatarX + AVATAR / 2, centerY + 0.5);

        ctx.font = F.who;
        ctx.fillStyle = theme.muted;
        ctx.textAlign = mine ? "right" : "left";
        ctx.textBaseline = "alphabetic";
        ctx.fillText(block.whoText, mine ? bubbleX + block.bubbleW : bubbleX, block.y + 11);

        roundRect(ctx, bubbleX, bubbleY, block.bubbleW, block.bubbleH, RADIUS);
        ctx.fillStyle = colors[0];
        ctx.fill();

        ctx.font = F.body;
        ctx.fillStyle = colors[1];
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        block.lines.forEach((line, index) => {
          if (!line) return;
          ctx.fillText(line, bubbleX + BUBBLE_PX, bubbleY + BUBBLE_PY + LINE * (index + 0.5));
        });

        // 첨부가 있던 말풍선은 그림 안에서 배지 카드로만 표시한다.
        if (block.chip) {
          const chipY = bubbleY + BUBBLE_PY + block.textH + 1;
          roundRect(ctx, bubbleX + BUBBLE_PX, chipY, block.chipW, CHIP_H - 8, 8);
          ctx.fillStyle = theme.card;
          ctx.globalAlpha = 0.6;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.font = F.chip;
          ctx.fillStyle = colors[1];
          ctx.textBaseline = "middle";
          ctx.fillText(block.chip, bubbleX + BUBBLE_PX + 10, chipY + (CHIP_H - 8) / 2);
        }

        ctx.font = F.time;
        ctx.fillStyle = theme.muted;
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = mine ? "right" : "left";
        ctx.fillText(block.time, mine ? bubbleX + block.bubbleW : bubbleX, bubbleY + block.bubbleH + 12);
        return;
      }
    });

    ctx.font = F.time;
    ctx.fillStyle = theme.muted;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("AI 비서실", model.width / 2, model.height - 10);
    ctx.restore();
  }

  /** 카톡식 구간 선택 — 순수 함수라 테스트에서 그대로 돌린다. */
  const select = {
    empty() { return { start: null, end: null }; },
    tap(sel, index, total) {
      const last = Math.max(0, (Number(total) || 1) - 1);
      const i = Math.max(0, Math.min(last, Number(index) || 0));
      if (sel && sel.start !== null && sel.start !== undefined && sel.end !== null && sel.end !== undefined) {
        return { start: i, end: null };
      }
      if (!sel || sel.start === null || sel.start === undefined) return { start: i, end: null };
      return { start: Number(sel.start), end: i };
    },
    range(sel) {
      if (!sel || sel.start === null || sel.start === undefined) return null;
      const end = sel.end === null || sel.end === undefined ? Number(sel.start) : Number(sel.end);
      return [Math.min(Number(sel.start), end), Math.max(Number(sel.start), end)];
    },
    count(sel) {
      const range = select.range(sel);
      return range ? range[1] - range[0] + 1 : 0;
    },
    complete(sel) {
      return Boolean(sel) && sel.start !== null && sel.start !== undefined && sel.end !== null && sel.end !== undefined;
    },
    has(sel, index) {
      const range = select.range(sel);
      return Boolean(range) && index >= range[0] && index <= range[1];
    },
    isAnchor(sel, index) {
      if (!sel) return false;
      return sel.start === index || sel.end === index;
    },
    hint(sel) {
      if (!sel || sel.start === null || sel.start === undefined) return "캡처를 시작할 말풍선을 선택해주세요";
      if (sel.end === null || sel.end === undefined) return "끝 말풍선을 선택해주세요 (같은 말풍선을 누르면 1개만 캡처)";
      return select.count(sel) + "개 말풍선을 캡처해요 · 다른 말풍선을 누르면 처음부터 다시 고릅니다";
    },
    slice(rows, sel) {
      const range = select.range(sel);
      if (!range) return [];
      return (rows || []).slice(range[0], range[1] + 1);
    },
  };

  return {
    W, PAD, AVATAR, BUBBLE_MAX, LINE, CHIP_H, MAX_HEIGHT, F,
    wrapText, layout, draw, roundRect, attachmentLabel, select,
  };
})();
/* @capture:end */


  // ------------------------------------------------- 말풍선·첨부 표시 도우미
  const ATTACH_LINE_RE = /^\s*\[첨부:[^\]]*\]\s*$/gm;

  /** 본문에 박힌 `[첨부: …]` 안내 줄은 화면에서 숨긴다(말풍선 아래 카드로 보여 준다). */
  function displayText(text) {
    return String(text === undefined || text === null ? "" : text)
      .replace(ATTACH_LINE_RE, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function humanSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)}KB`;
    return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)}MB`;
  }

  function fileKind(file) {
    const type = String((file && file.type) || "").toLowerCase();
    if (type.indexOf("image/") === 0) return "image";
    if (type.indexOf("video/") === 0) return "video";
    return "file";
  }

  function openLightbox(url, alt) {
    if (!url) return;
    els.lightboxImg.src = url;
    els.lightboxImg.alt = alt || "첨부 사진";
    els.lightbox.classList.remove("hidden");
  }

  function closeLightbox() {
    els.lightbox.classList.add("hidden");
    els.lightboxImg.removeAttribute("src");
  }

  /** 말풍선 아래 첨부: 사진=썸네일(탭하면 크게), 영상=인라인 플레이어, 그 밖=내려받기 링크 */
  function attachmentsView(list) {
    const wrap = el("div", "attach-list");
    (list || []).forEach((att) => {
      if (!att || !att.url) return;
      const mime = String(att.mime || "");
      const kind = att.kind || (mime.indexOf("video/") === 0 ? "video" : mime.indexOf("image/") === 0 ? "image" : "file");
      if (kind === "image") {
        const button = el("button", "attach-thumb");
        button.type = "button";
        button.title = att.name || "사진";
        const img = document.createElement("img");
        img.src = att.url;
        img.alt = att.name || "사진";
        img.loading = "lazy";
        button.append(img);
        button.addEventListener("click", () => openLightbox(att.url, att.name));
        wrap.append(button);
        return;
      }
      if (kind === "video") {
        const frame = el("div", "attach-video");
        const video = document.createElement("video");
        video.src = att.url;
        video.controls = true;
        video.playsInline = true;
        video.preload = "metadata";
        frame.append(video);
        wrap.append(frame);
        return;
      }
      const link = el("a", "attach-file");
      link.href = att.url;
      link.download = att.name || "";
      link.target = "_blank";
      link.rel = "noopener";
      link.append(el("span", "attach-ico", "📎"));
      link.append(el("span", "attach-name", att.name || "파일"));
      link.append(el("span", "attach-size", humanSize(att.size)));
      wrap.append(link);
    });
    return wrap;
  }

  // --------------------------------------------------------------- 첨부 올리기
  function previewBox(scope) {
    return scope === "desk" ? els.deskPreview : els.roomPreview;
  }

  function fileInput(scope) {
    return scope === "desk" ? els.deskFile : els.roomFile;
  }

  function renderAttachPreview(scope) {
    const box = previewBox(scope);
    const list = state.attachments[scope];
    box.replaceChildren();
    box.classList.toggle("hidden", !list.length);
    list.forEach((entry) => {
      const chip = el("div", "attach-chip");
      if (entry.uploading) chip.classList.add("is-busy");
      if (entry.error) chip.classList.add("is-error");
      const thumb = el("span", "chip-thumb");
      if (entry.previewUrl) {
        const img = document.createElement("img");
        img.src = entry.previewUrl;
        img.alt = entry.name || "첨부";
        thumb.append(img);
      } else {
        thumb.textContent = entry.kind === "video" ? "🎬" : "📄";
      }
      const meta = el("span", "chip-meta");
      meta.append(el("b", "", entry.name || "파일"));
      meta.append(el("span", "", entry.error ? entry.error : entry.uploading ? "올리는 중…" : humanSize(entry.size)));
      const remove = el("button", "chip-x", "✕");
      remove.type = "button";
      remove.setAttribute("aria-label", "첨부 빼기");
      remove.addEventListener("click", () => dropAttachment(scope, entry.key));
      chip.append(thumb, meta, remove);
      box.append(chip);
    });
  }

  function dropAttachment(scope, key) {
    const entry = state.attachments[scope].find((item) => item.key === key);
    if (entry && entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    state.attachments[scope] = state.attachments[scope].filter((item) => item.key !== key);
    renderAttachPreview(scope);
  }

  function clearAttachments(scope) {
    state.attachments[scope].forEach((entry) => {
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    });
    state.attachments[scope] = [];
    renderAttachPreview(scope);
  }

  function authHeaders() {
    const headers = { Accept: "application/json" };
    if (state.session && state.session.token) headers.Authorization = `Bearer ${state.session.token}`;
    return headers;
  }

  /** 올리기 실패를 상태 코드·사유와 함께 전한다. */
  class UploadError extends Error {
    constructor(message, status) {
      const text = status ? `${message} (HTTP ${status})` : message;
      super(text);
      this.name = "UploadError";
      this.status = status || 0;
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new UploadError("기기에서 파일을 읽지 못했어요", 0));
      reader.readAsDataURL(file);
    });
  }

  function savedFile(response, data, how) {
    if (!response.ok || !data || !data.ok) {
      const reason = (data && (data.detail || data.message)) || `업로드 거부 (${how})`;
      throw new UploadError(String(reason).slice(0, 160), response.status);
    }
    const saved = (data.files || [])[0];
    if (!saved) throw new UploadError("서버가 첨부를 저장하지 못했어요", response.status || 502);
    return saved;
  }

  /** multipart/form-data 로 올린다(평상시 경로). */
  async function uploadMultipart(file) {
    const form = new FormData();
    form.append("file", file, file.name || "file");
    let response;
    try {
      response = await fetch(`${BASE}/api/agent-chat/upload`, {
        method: "POST",
        headers: authHeaders(),
        body: form,
      });
    } catch (_) {
      throw new UploadError("multipart 전송이 막혔어요", 0);
    }
    if (response.status === 401) {
      endSession("세션이 만료됐어요. 다시 로그인해 주세요.");
      throw new UploadError("세션이 만료됐어요", 401);
    }
    const data = await response.json().catch(() => null);
    return savedFile(response, data, "multipart");
  }

  /** 같은 파일을 JSON(base64)로 다시 보낸다 — 모바일 망·중계 서버가 multipart 를 깨뜨릴 때. */
  async function uploadBase64(file) {
    const dataUrl = await readFileAsDataUrl(file);
    const comma = dataUrl.indexOf(",");
    if (comma < 0) throw new UploadError("기기에서 파일을 읽지 못했어요", 0);
    const headers = Object.assign(authHeaders(), { "Content-Type": "application/json" });
    let response;
    try {
      response = await fetch(`${BASE}/api/agent-chat/upload`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: file.name || "file",
          mime: file.type || "application/octet-stream",
          data_base64: dataUrl.slice(comma + 1),
        }),
      });
    } catch (_) {
      throw new UploadError("base64 재시도도 서버에 닿지 못했어요", 0);
    }
    if (response.status === 401) {
      endSession("세션이 만료됐어요. 다시 로그인해 주세요.");
      throw new UploadError("세션이 만료됐어요", 401);
    }
    const data = await response.json().catch(() => null);
    return savedFile(response, data, "base64");
  }

  /** 파일 하나를 릴레이에 올리고 {id, url, …} 을 받는다.
   *  multipart 가 막히면(네트워크·415·5xx) 같은 파일을 JSON(base64)로 한 번 더 시도한다.
   *  세션 만료(401)·용량 초과(413)는 다시 보내도 같으니 그대로 알린다. */
  async function uploadOne(file) {
    let first = null;
    try {
      return await uploadMultipart(file);
    } catch (error) {
      first = error;
      const status = (error && error.status) || 0;
      if (status === 401 || status === 403 || status === 413) throw error;
    }
    try {
      return await uploadBase64(file);
    } catch (second) {
      const status = (second && second.status) || 0;
      if (status === 401 || status === 403 || status === 413) throw second;
      const reason = (second && second.message) || "첨부를 올리지 못했어요";
      throw new UploadError(`${reason} · 처음 시도: ${first ? first.message : "알 수 없음"}`, status);
    }
  }

  async function addFiles(scope, fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    for (const file of files) {
      const kind = fileKind(file);
      const entry = {
        key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || "파일",
        size: file.size,
        mime: file.type || "",
        kind,
        previewUrl: kind === "image" ? URL.createObjectURL(file) : "",
        uploading: true,
        error: "",
        id: "",
        url: "",
      };
      state.attachments[scope].push(entry);
      renderAttachPreview(scope);
      try {
        const saved = await uploadOne(file);
        entry.id = saved.id || "";
        entry.url = saved.url || "";
        entry.mime = saved.mime || entry.mime;
        entry.name = saved.name || entry.name;
        entry.size = Number(saved.size) || entry.size;
        entry.kind = saved.kind || entry.kind;
        entry.uploading = false;
      } catch (error) {
        entry.uploading = false;
        entry.error = (error && error.message) || "올리지 못했어요";
      }
      renderAttachPreview(scope);
    }
  }

  function readyAttachments(scope) {
    return state.attachments[scope].filter((entry) => entry.id && !entry.uploading && !entry.error);
  }

  function attachmentsBusy(scope) {
    return state.attachments[scope].some((entry) => entry.uploading);
  }

  // ------------------------------------------------------------- 구간 캡처 UI
  function measureFactory(ctx) {
    const cache = new Map();
    return (text, font) => {
      const key = `${font}\u0001${text}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      ctx.font = font;
      const width = ctx.measureText(text).width;
      cache.set(key, width);
      return width;
    };
  }

  function captureAdapter(measure) {
    return {
      measure,
      title: "AI 비서실",
      subtitle: "산이 · 솜이 · 원이 · 부이",
      meta: `${fmtDay(new Date().toISOString())} 캡처`,
    };
  }

  function captureTheme() {
    const cs = getComputedStyle(document.documentElement);
    const read = (name, fallback) => (cs.getPropertyValue(name) || "").trim() || fallback;
    return {
      panel: read("--panel", "#FBFAF6"),
      card: read("--card", "#FFFFFF"),
      ink: read("--ink", "#1F2023"),
      muted: read("--muted", "#7C766B"),
      line: read("--line-strong", "rgba(31,32,35,.16)"),
      me: read("--me", "#FEE500"),
      meInk: read("--me-ink", "#3A2E00"),
      pickle: read("--pickle", "#CBF2E2"),
      pickleInk: read("--pickle-ink", "#0E4A38"),
      pickle2: read("--pickle2", "#D6E9FF"),
      pickle2Ink: read("--pickle2-ink", "#123A5E"),
      muse: read("--muse", "#EBE2FF"),
      museInk: read("--muse-ink", "#3B2A63"),
      vooy: read("--vooy", "#FFE1C8"),
      vooyInk: read("--vooy-ink", "#5B3418"),
      all: read("--all", "#DCD3F7"),
      allInk: read("--all-ink", "#3A2A63"),
    };
  }

  function stampName() {
    const date = new Date(Date.now() + 9 * 3600 * 1000);
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
  }

  function paintCapture() {
    const active = state.capture.active;
    const sel = state.capture.sel;
    els.roomFeed.classList.toggle("is-capturing", active);
    els.captureBtn.classList.toggle("is-on", active);
    els.captureBar.classList.toggle("hidden", !active);
    els.captureDock.classList.toggle("hidden", !active);
    els.roomFeed.querySelectorAll("[data-row]").forEach((node) => {
      const index = Number(node.dataset.row);
      const on = active && CAPTURE.select.has(sel, index);
      node.classList.toggle("cap-on", on);
      node.classList.toggle("cap-dim", active && !on);
      node.classList.toggle("cap-anchor", active && CAPTURE.select.isAnchor(sel, index));
    });
    els.captureStep.textContent = CAPTURE.select.hint(sel);
    const count = CAPTURE.select.count(sel);
    els.captureCount.textContent = `${count}개 선택`;
    els.captureSave.disabled = !count;
    els.captureShare.disabled = !count;
  }

  function startCapture() {
    if (state.tab !== "room") switchTab("room");
    if (!state.feed.filter((item) => !state.hidden.has(item.id)).length) {
      toast("아직 캡처할 대화가 없어요");
      return;
    }
    state.capture.active = true;
    state.capture.sel = CAPTURE.select.empty();
    renderRoom();
    toast("캡처할 첫 말풍선을 눌러 주세요");
  }

  function endCapture() {
    const wasActive = state.capture.active;
    state.capture.active = false;
    state.capture.sel = CAPTURE.select.empty();
    if (els.capturePreview && !els.capturePreview.classList.contains("hidden")) closeShotSheet();
    if (wasActive) renderRoom();
  }

  function tapCaptureRow(index) {
    state.capture.sel = CAPTURE.select.tap(state.capture.sel, index, state.capture.rows.length);
    paintCapture();
  }

  function captureCanvas() {
    const rows = CAPTURE.select.slice(state.capture.rows, state.capture.sel);
    if (!rows.length) return null;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext && canvas.getContext("2d");
    if (!ctx) throw new Error("이 브라우저에서는 캡처를 그릴 수 없어요");
    const model = CAPTURE.layout(rows, captureAdapter(measureFactory(ctx)));
    canvas.width = Math.round(model.width * model.scale);
    canvas.height = Math.round(model.height * model.scale);
    CAPTURE.draw(ctx, model, captureTheme());
    return canvas;
  }

  // ── 캡처 저장: 먼저 그림을 보여 주고, 진짜 <a download> 를 손으로 누르게 한다 ──
  // toDataURL 은 동기라 누른 그 순간에 blob: 주소까지 만들 수 있다(예전 toBlob 콜백은 제스처 밖이었다).
  let captureShot = null;

  function dataUrlBlob(dataUrl) {
    try {
      const text = String(dataUrl || "");
      const comma = text.indexOf(",");
      if (comma < 0 || typeof atob !== "function" || typeof Blob !== "function") return null;
      const head = text.slice(0, comma);
      if (head.indexOf("base64") < 0) return null;
      const binary = atob(text.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const mime = (head.match(/^data:([^;]+)/) || [])[1] || "image/png";
      return new Blob([bytes], { type: mime });
    } catch {
      return null;
    }
  }

  /** 저장 링크에 쓸 주소. blob: 이 우선, 막히면 data: 로 내려간다. */
  function shotUrl(dataUrl) {
    const blob = dataUrlBlob(dataUrl);
    try {
      if (blob && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        return { url: URL.createObjectURL(blob), blob, revoke: true };
      }
    } catch {
      /* data: 주소로 */
    }
    return { url: dataUrl, blob, revoke: false };
  }

  function releaseShot() {
    if (captureShot && captureShot.revoke) {
      try {
        URL.revokeObjectURL(captureShot.url);
      } catch {
        /* 무시 */
      }
    }
    captureShot = null;
  }

  function closeShotSheet() {
    els.capturePreview.classList.add("hidden");
    try {
      els.capturePreviewImg.removeAttribute("src");
    } catch {
      /* 무시 */
    }
  }

  /** 만든 그림을 시트에 띄운다. 저장은 시트 안의 <a download> 를 사용자가 직접 누른다. */
  function openShotSheet(canvas, name, count) {
    const dataUrl = canvas.toDataURL("image/png");
    releaseShot();
    const made = shotUrl(dataUrl);
    const kb = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
    captureShot = { name, dataUrl, url: made.url, blob: made.blob, revoke: made.revoke };
    els.capturePreviewImg.src = dataUrl;
    els.captureGallery.href = made.url;
    els.captureGallery.download = name;
    els.capturePreviewMeta.textContent = `${count}개 말풍선 · ${kb}KB`;
    els.capturePreview.classList.remove("hidden");
  }

  /** 시트를 못 띄우는 경우의 마지막 수단: 누른 그 순간 <a download> 를 직접 누른다. */
  function saveCanvas(canvas, name) {
    const made = shotUrl(canvas.toDataURL("image/png"));
    const link = document.createElement("a");
    link.href = made.url;
    link.download = name;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    setTimeout(() => {
      try {
        link.remove();
      } catch {
        /* 무시 */
      }
      if (made.revoke) {
        try {
          URL.revokeObjectURL(made.url);
        } catch {
          /* 무시 */
        }
      }
    }, 4000);
  }

  function shotFile(shot) {
    if (!shot || !shot.blob) return null;
    try {
      return new File([shot.blob], shot.name, { type: "image/png" });
    } catch {
      return null;
    }
  }

  /** 시트에 만든 그림을 폰 공유창으로 넘긴다. 공유가 막힌 기기면 저장 버튼을 안내한다. */
  function shareShot() {
    if (!captureShot) return;
    const hint = "이 브라우저에서는 공유 대신 🖼️ 갤러리에 저장을 눌러 주세요";
    const file = shotFile(captureShot);
    if (!file || !navigator.share) {
      toast(hint);
      return;
    }
    if (navigator.canShare && !navigator.canShare({ files: [file] })) {
      toast(hint);
      return;
    }
    navigator
      .share({ files: [file], title: "AI 비서실 캡처" })
      .then(() => toast("공유 창을 열었어요"))
      .catch(() => {
        /* 사용자가 취소 */
      });
  }

  function doCapture(share) {
    try {
      const rows = CAPTURE.select.slice(state.capture.rows, state.capture.sel);
      const canvas = captureCanvas();
      if (!canvas) {
        toast("캡처할 말풍선을 골라 주세요");
        return;
      }
      const name = `ai-office-chat-${stampName()}.png`;
      if (!els.capturePreview) {
        saveCanvas(canvas, name);
        return;
      }
      openShotSheet(canvas, name, rows.length);
      if (share) shareShot();
    } catch (error) {
      toast((error && error.message) || "캡처하지 못했어요");
    }
  }

  function renderRoom() {
    const nearBottom =
      els.roomFeed.scrollHeight - els.roomFeed.scrollTop - els.roomFeed.clientHeight < 120;
    els.roomFeed.replaceChildren();

    // 화면에 그린 말풍선 순서대로 캡처용 설명을 모은다(구간 선택의 기준).
    const rows = [];
    state.capture.rows = rows;
    const track = (node, descriptor) => {
      const index = rows.push(descriptor) - 1;
      node.dataset.row = String(index);
      node.addEventListener("click", (event) => {
        if (!state.capture.active) return;
        event.preventDefault();
        event.stopPropagation();
        tapCaptureRow(Number(node.dataset.row));
      });
      return node;
    };

    const agentLabel = (id) => (AGENT_BY_ID[id] ? AGENT_BY_ID[id].label : ME.includes(id) ? "나" : id || "");
    const rowDescriptor = (item, parsed, reach) => {
      const mine = isMine(item);
      const agent = agentOf(item);
      const text = parsed
        ? [parsed.topic, parsed.body && parsed.body !== parsed.topic ? parsed.body : ""]
            .filter(Boolean)
            .map(displayText)
            .join("\n")
        : displayText(item.message);
      return {
        kind: "row",
        mine,
        agentId: mine ? "me" : agent ? agent.id : "unknown",
        who: mine ? "나" : item.source_label || agentLabel(item.source),
        badge: Array.isArray(reach) && reach.length > 1 ? `${reach.length}명에게` : "",
        emoji: mine ? "나" : agent ? agent.emoji : "?",
        time: fmtTime(item.created_at),
        text,
        attachments: Array.isArray(item.attachments) ? item.attachments : [],
        day: fmtDay(item.created_at),
      };
    };
    const replyDescriptor = (item) => {
      const agent = AGENT_BY_ID[item.target] || null;
      const when = item.replied_at || item.created_at;
      return {
        kind: "row",
        mine: false,
        agentId: item.target || "unknown",
        who: item.target_label || agentLabel(item.target),
        badge: "",
        emoji: agent ? agent.emoji : "?",
        time: fmtTime(when),
        text: displayText(item.reply),
        attachments: [],
        day: fmtDay(when),
      };
    };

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
          els.roomFeed.append(
            track(relayBadge(head, parsed), {
              kind: "note",
              text: `${parsed.turn}/${parsed.max}턴 · ${head.target_label || agentLabel(head.target)}에게 전달`,
              day,
            }),
          );
        } else {
          els.roomFeed.append(track(bubble(head, parsed), rowDescriptor(head, parsed)));
        }
        if (head.status === "done" && head.reply) {
          els.roomFeed.append(track(replyBubble(head), replyDescriptor(head)));
        }
        return;
      }

      // 내 질문은 한 번만. 아직 답이 없는 대상은 말풍선 없이 상태줄에서만 기다린다.
      const reach = group.items.map((item) => item.target);
      els.roomFeed.append(
        track(
          bubble(head, null, {
            hideIds: group.items.map((item) => item.id),
            reach,
          }),
          rowDescriptor(head, null, reach),
        ),
      );
      group.items.forEach((item) => {
        if (item.status === "done" && item.reply) {
          els.roomFeed.append(track(replyBubble(item), replyDescriptor(item)));
        }
      });
    });

    updateStatus();
    ackSeen(state.feed.filter((item) => ME.includes(item.target)));
    if (nearBottom) els.roomFeed.scrollTop = els.roomFeed.scrollHeight;
    paintCapture();
  }

  function relayBadge(item, parsed) {
    const wrap = el("details", "relay");
    const summary = el("summary");
    summary.textContent = `🤝 회의 ${parsed.turn}/${parsed.max} · ${item.target_label}에게 전달 중`;
    wrap.append(summary);
    const pre = el("pre", "relay-pre");
    richText(pre, displayText(parsed.body || parsed.topic || ""));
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
      attachments: [],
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
        richText(sub, displayText(parsed.body));
        text.append(sub);
      }
    } else {
      richText(text, displayText(item.message));
    }
    body.append(text);
    // 꾹 누르면 이 말풍선의 본문만 복사된다 — 이름·시간·숨기기 버튼은 빠진다.
    text.dataset.copy = parsed
      ? [parsed.topic || item.topic, parsed.body && parsed.body !== parsed.topic ? parsed.body : ""]
          .filter(Boolean)
          .map(displayText)
          .join("\n")
      : displayText(item.message);
    const copyNote = (value, ok) => toast(ok ? "메시지를 복사했어요" : "복사하지 못했어요 · 다시 시도해 주세요");
    COPYPRESS.attach(text, { enabled: () => !state.capture.active, onCopy: copyNote });
    const copyBtn = el("button", "copy-btn", "복사");
    copyBtn.type = "button";
    copyBtn.title = "메시지 복사";
    copyBtn.setAttribute("aria-label", "메시지 복사");
    copyBtn.addEventListener("click", () => {
      if (state.capture.active) return; // 캡처 구간 고르는 중에는 말풍선 선택을 방해하지 않는다
      COPYPRESS.copy(text, { onCopy: copyNote });
    });
    top.append(copyBtn);
    if (Array.isArray(item.attachments) && item.attachments.length) {
      body.append(attachmentsView(item.attachments));
    }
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
    const ready = readyAttachments("desk");
    if (!text && !ready.length) {
      els.deskInput.focus();
      return;
    }
    if (attachmentsBusy("desk")) {
      toast("첨부를 올리는 중이에요. 잠시만요");
      return;
    }
    els.deskSend.disabled = true;
    try {
      const body = { message: text, source: "web", target: state.deskTarget, meeting_turns: 1 };
      if (ready.length) body.attachments = ready.map((entry) => ({ id: entry.id }));
      const data = await api("/api/agent-chat/send", { method: "POST", body });
      els.deskInput.value = "";
      clearAttachments("desk");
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
    const ready = readyAttachments("room");
    if ((!text && !ready.length) || state.sending) {
      if (!text && !ready.length) els.roomInput.focus();
      return;
    }
    if (attachmentsBusy("room")) {
      toast("첨부를 올리는 중이에요. 잠시만요");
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
    if (ready.length) body.attachments = ready.map((entry) => ({ id: entry.id }));

    try {
      const data = await api("/api/agent-chat/send", { method: "POST", body });
      els.roomInput.value = "";
      autoGrow(els.roomInput);
      clearAttachments("room");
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

  // 📸 말풍선 구간 캡처
  els.captureBtn.addEventListener("click", () => {
    if (state.capture.active) endCapture();
    else startCapture();
  });
  els.captureCancel.addEventListener("click", endCapture);
  els.captureClear.addEventListener("click", () => {
    state.capture.sel = CAPTURE.select.empty();
    paintCapture();
  });
  els.captureSave.addEventListener("click", () => doCapture(false));
  els.captureShare.addEventListener("click", () => doCapture(true));
  els.capturePreviewClose.addEventListener("click", closeShotSheet);
  els.capturePreviewShare.addEventListener("click", shareShot);
  els.captureGallery.addEventListener("click", () => {
    if (!captureShot) return;
    toast("저장 창이 열리면 '저장'을 눌러 주세요");
  });
  els.capturePreview.addEventListener("click", (event) => {
    if (event.target === els.capturePreview) closeShotSheet();
  });

  // 📎 사진·영상·파일 첨부
  els.roomAttach.addEventListener("click", () => els.roomFile.click());
  els.deskAttach.addEventListener("click", () => els.deskFile.click());
  els.roomFile.addEventListener("change", () => {
    addFiles("room", els.roomFile.files);
    els.roomFile.value = "";
  });
  els.deskFile.addEventListener("change", () => {
    addFiles("desk", els.deskFile.files);
    els.deskFile.value = "";
  });

  els.lightboxClose.addEventListener("click", closeLightbox);
  els.lightbox.addEventListener("click", (event) => {
    if (event.target === els.lightbox) closeLightbox();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!els.lightbox.classList.contains("hidden")) {
      closeLightbox();
      return;
    }
    if (state.capture.active) endCapture();
  });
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
