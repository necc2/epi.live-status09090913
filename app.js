
const STATUS_URL = "./status.json";
const HISTORY_URL = "./history.json";

const labels = {
  LIVE: "配信中",
  OFFLINE: "オフライン",
  UNKNOWN: "確認不能"
};

const periods = {
  "7": "過去7日間",
  "30": "過去30日間",
  "90": "過去90日間",
  "all": "全期間"
};

let creators = [];
let historyData = {};
let isLoading = false;
let selectedCreator = null;
let selectedPeriod = "30";
let selectedViewerSession = null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function profileUrl(username) {
  const clean = String(username || "").replace(/^@/, "");
  return "https://www.tiktok.com/@" + encodeURIComponent(clean);
}

function getCreatorHistoryRecord(creator) {
  if (!creator) return null;

  const records = historyData.creators || {};

  // 新しい固定ID形式を優先
  if (creator.member_id && records[creator.member_id]) {
    return records[creator.member_id];
  }

  // 旧形式の履歴にも対応
  const usernames = [
    creator.username,
    ...(creator.previous_usernames || [])
  ];

  for (const username of usernames) {
    if (username && records[username]) {
      return records[username];
    }
  }

  return null;
}


function formatDuration(seconds) {
  seconds = Math.max(0, Math.floor(Number(seconds) || 0));

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) return `${hours}時間${minutes}分`;
  return `${minutes}分`;
}

function getSessionDuration(session) {
  if (Number.isFinite(Number(session.duration_seconds))) {
    return Math.max(0, Number(session.duration_seconds));
  }

  if (session.started_at && session.ended_at) {
    const start = new Date(session.started_at).getTime();
    const end = new Date(session.ended_at).getTime();

    if (Number.isFinite(start) && Number.isFinite(end)) {
      return Math.max(0, (end - start) / 1000);
    }
  }

  return 0;
}

function render() {
  const q = document.getElementById("search").value.trim().toLowerCase();

  const filtered = creators.filter(c =>
    String(c.name || "").toLowerCase().includes(q) ||
    String(c.username || "").toLowerCase().includes(q)
  );

  const rank = { LIVE: 0, OFFLINE: 1, UNKNOWN: 2 };

  filtered.sort((a, b) =>
    (rank[a.status] ?? 2) - (rank[b.status] ?? 2) ||
    String(a.name || a.username).localeCompare(
      String(b.name || b.username), "ja"
    )
  );

  document.getElementById("live-count").textContent =
    creators.filter(c => c.status === "LIVE").length;

  document.getElementById("offline-count").textContent =
    creators.filter(c => c.status === "OFFLINE").length;

  document.getElementById("unknown-count").textContent =
    creators.filter(c => c.status === "UNKNOWN").length;

  const list = document.getElementById("creator-list");

  if (!filtered.length) {
    list.innerHTML = `<p class="message">${
      creators.length
        ? "検索結果がありません。"
        : "登録クリエイターがいません。"
    }</p>`;
    return;
  }

  list.innerHTML = filtered.map(c => {
    const status = ["LIVE", "OFFLINE", "UNKNOWN"].includes(c.status)
      ? c.status
      : "UNKNOWN";

    const checked = c.checked_at
      ? new Date(c.checked_at).toLocaleString("ja-JP")
      : "未確認";

    return `<article
      class="creator"
      data-username="${escapeHtml(c.username)}"
      role="button"
      tabindex="0"
    >
      <div class="creator-main">
        <div class="creator-name">
          ${escapeHtml(c.name || c.username)}
        </div>
        <div class="creator-id">
          <a href="${profileUrl(c.username)}"
             target="_blank"
             rel="noopener noreferrer">@${escapeHtml(c.username)}</a>
        </div>
      </div>
      <div class="right">
        <span class="state state-${status}">${labels[status]}</span>
        <div class="checked">最終確認：${escapeHtml(checked)}</div>
      </div>
    </article>`;     
  }).join("");
}

function showListPage() {
  selectedCreator = null;

  document.getElementById("list-page").hidden = false;
  document.getElementById("detail-page").hidden = true;
  document.getElementById("refresh").hidden = false;

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showDetailPage(username) {
  const creator = creators.find(c => c.username === username);

  if (!creator) return;

  selectedCreator = creator;

  document.getElementById("list-page").hidden = true;
  document.getElementById("detail-page").hidden = false;
  document.getElementById("refresh").hidden = true;

  document.getElementById("detail-name").textContent =
    creator.name || creator.username;

  document.getElementById("detail-username").textContent =
    "@" + creator.username;

  document.getElementById("detail-tiktok").href =
    profileUrl(creator.username);

  const status = ["LIVE", "OFFLINE", "UNKNOWN"].includes(creator.status)
    ? creator.status
    : "UNKNOWN";

  document.getElementById("detail-status").innerHTML =
    `<span class="state state-${status}">${labels[status]}</span>`;

  selectedPeriod = "30";

  document.querySelectorAll("[data-period]").forEach(button => {
    button.classList.toggle(
      "selected",
      button.dataset.period === selectedPeriod
    );
  });

  renderAnalytics();

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getFilteredSessions() {
  if (!selectedCreator) return [];

  const record = getCreatorHistoryRecord(selectedCreator);

　if (!record || !Array.isArray(record.sessions)) return [];

  const now = Date.now();

  let sessions = record.sessions.filter(session =>
    session.started_at &&
    session.ended_at &&
    Number.isFinite(new Date(session.started_at).getTime())
  );

  if (selectedPeriod !== "all") {
    const days = Number(selectedPeriod);
    const limit = now - days * 24 * 60 * 60 * 1000;

    sessions = sessions.filter(session =>
      new Date(session.started_at).getTime() >= limit
    );
  }

  return sessions.sort((a, b) =>
    new Date(b.started_at) - new Date(a.started_at)
  );
}

function renderBarChart(elementId, labels, values) {
  const element = document.getElementById(elementId);
  const max = Math.max(1, ...values);

  element.innerHTML = labels.map((label, index) => {
    const value = values[index] || 0;
    const width = value === 0 ? 0 : Math.max(2, value / max * 100);

    return `<div class="bar-row">
      <span class="bar-label">${escapeHtml(label)}</span>
      <div class="bar-track">
        <div class="bar-fill" style="width:${width}%"></div>
      </div>
      <span class="bar-value">${value}</span>
    </div>`;
  }).join("");
}

function renderViewerChart(sessions) {
  const element = document.getElementById("viewer-chart");

  if (!sessions.length) {
    element.innerHTML =
      `<p class="message">配信記録はまだありません。</p>`;
    return;
  }

  // 最新の配信を初期選択
  const sortedSessions = [...sessions].sort((a, b) =>
    new Date(b.started_at) - new Date(a.started_at)
  );

  if (!sortedSessions.some(session =>
    session.started_at === selectedViewerSession
  )) {
    selectedViewerSession = sortedSessions[0].started_at;
  }

  const session = sortedSessions.find(item =>
    item.started_at === selectedViewerSession
  );

  const samples = (session.viewer_samples || [])
    .map(sample => ({
      checked_at: sample.checked_at,
      user_count: Number(sample.user_count)
    }))
    .filter(sample =>
      Number.isFinite(sample.user_count)
    )
    .sort((a, b) =>
      new Date(a.checked_at) - new Date(b.checked_at)
    );

  if (!samples.length) {
    element.innerHTML =
      `<p class="message">この配信の視聴者数データはありません。</p>`;
    return;
  }

  const width = 320;
  const height = 160;
  const left = 35;
  const right = 310;
  const top = 15;
  const bottom = 120;

  const max = Math.max(1, ...samples.map(s => s.user_count));

  const points = samples.map((sample, index) => {
    const x = samples.length === 1
      ? (left + right) / 2
      : left + index / (samples.length - 1) * (right - left);

    const y = bottom - sample.user_count / max * (bottom - top);

    return { x, y, sample };
  });

  const maxPoint = points.find(point =>
    point.sample.user_count === max
  );

  const maxTime = new Date(maxPoint.sample.checked_at)
    .toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit"
    });
  
  const line = points.map((point, index) =>
    `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
  ).join(" ");

  const circles = points.map(point =>
    `<circle cx="${point.x}" cy="${point.y}" r="3" fill="#2697e8"/>`
  ).join("");

  const firstTime = new Date(samples[0].checked_at)
    .toLocaleTimeString("ja-JP", {hour:"2-digit", minute:"2-digit"});

  const lastTime = new Date(samples[samples.length - 1].checked_at)
    .toLocaleTimeString("ja-JP", {hour:"2-digit", minute:"2-digit"});
　
  element.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" width="100%">
      <g stroke="currentColor" opacity="0.15">
        <path d="M${left} ${top} H${right}
                 M${left} ${(top + bottom) / 2} H${right}
                 M${left} ${bottom} H${right}"/>
      </g>
      <path d="${line}" fill="none" stroke="#2697e8"
        stroke-width="2.5" stroke-linecap="round"
        stroke-linejoin="round"/>
      ${circles}
      <g fill="currentColor" font-size="10">
        <text x="2" y="${top + 3}">${max}人</text>
        <text x="2" y="${bottom}">0人</text>
        <text x="${left}" y="145">${firstTime}</text>
        <text
         x="${maxPoint.x}"
         y="158"
         text-anchor="middle"
         fill="#2697e8"
         font-weight="bold"
　　　　　　　>最大 ${maxTime}</text>
        <text x="${right}" y="145" text-anchor="end">${lastTime}</text>
      </g>
    </svg>
  `;
}


function renderViewerSessionList(sessions) {
  const list = document.getElementById("viewer-session-list");
  const moreButton = document.getElementById("viewer-session-more");

  if (!list || !moreButton) return;

  const sortedSessions = [...sessions].sort((a, b) =>
    new Date(b.started_at) - new Date(a.started_at)
  );

  const expanded = list.dataset.expanded === "true";
  const visibleSessions = expanded
    ? sortedSessions
    : sortedSessions.slice(0, 3);

  list.innerHTML = visibleSessions.map((session, index) => {
    const start = new Date(session.started_at);
    const end = new Date(session.ended_at);

    const startDate = start.toLocaleDateString("ja-JP");
    const endDate = end.toLocaleDateString("ja-JP");

    const dateLabel = startDate === endDate
      ? startDate
      : `${startDate}〜${endDate}`;

    const startTime = start.toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit"
    });

    const endTime = end.toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit"
    });

    const samples = session.viewer_samples || [];
    const counts = samples
      .map(sample => Number(sample.user_count))
      .filter(Number.isFinite);

    const max = counts.length ? Math.max(...counts) : null;

    return `
  <button
    class="viewer-session-item ${session.started_at === selectedViewerSession ? "selected" : ""}"
    data-session-index="${index}"
    type="button"
  >
    <strong>${escapeHtml(dateLabel)}</strong>
    <div class="viewer-session-info">
      <span>${escapeHtml(startTime)}〜${escapeHtml(endTime)}</span>
      <span>最大視聴者数：${max === null ? "データなし" : `${max}人`}</span>
    </div>
  </button>
`;
  }).join("");

  moreButton.hidden = sortedSessions.length <= 3;

  moreButton.textContent = expanded
    ? "閉じる"
    : `もっと見る（残り${Math.max(0, sortedSessions.length - 3)}件）`;

  list.querySelectorAll(".viewer-session-item").forEach(button => {
    button.onclick = () => {
      const index = Number(button.dataset.sessionIndex);
      const session = sortedSessions[index];

      if (!session) return;

      selectedViewerSession = session.started_at;
      renderViewerChart(sessions);
    };
  });

  moreButton.onclick = () => {
    list.dataset.expanded =
      list.dataset.expanded === "true" ? "false" : "true";

    renderViewerSessionList(sessions);
  };
}


function renderAnalytics() {
    
  if (!selectedCreator) return;

  const sessions = getFilteredSessions();

  document.getElementById("analytics-period-label").textContent =
    periods[selectedPeriod];

  const count = sessions.length;

  const totalSeconds = sessions.reduce(
    (sum, session) => sum + getSessionDuration(session), 0
  );

  const averageSeconds = count ? totalSeconds / count : 0;

  const longestSeconds = count
    ? Math.max(...sessions.map(getSessionDuration))
    : 0;

  document.getElementById("stat-count").textContent =
    `${count}回`;

  document.getElementById("stat-total").textContent =
    formatDuration(totalSeconds);

  document.getElementById("stat-average").textContent =
    formatDuration(averageSeconds);

  document.getElementById("stat-longest").textContent =
    formatDuration(longestSeconds);

  // 視聴者数の集計
  const viewerSamples = sessions.flatMap(
    session => session.viewer_samples || []
  );

  const viewerCounts = viewerSamples
    .map(sample => Number(sample.user_count))
    .filter(count => Number.isFinite(count));

  const maxViewers = viewerCounts.length
    ? Math.max(...viewerCounts)
    : 0;

  const averageViewers = viewerCounts.length
    ? viewerCounts.reduce((sum, count) => sum + count, 0) / viewerCounts.length
    : 0;

  document.getElementById("stat-max-viewers").textContent =
    viewerCounts.length ? `${maxViewers}人` : "-";

  document.getElementById("stat-average-viewers").textContent =
    viewerCounts.length
      ? `${Math.round(averageViewers)}人`
      : "-";

  // 曜日別集計（月曜日始まり）
  const weekdays = ["月", "火", "水", "木", "金", "土", "日"];
  const weekdayCounts = Array(7).fill(0);

  sessions.forEach(session => {
    const day = new Date(session.started_at).getDay();
    const index = (day + 6) % 7;
    weekdayCounts[index]++;
  });

  renderViewerChart(sessions);
  renderViewerSessionList(sessions);
  renderBarChart("weekday-chart", weekdays, weekdayCounts);

  // 4時間ごとの時間帯集計
  const hourLabels = [
    "0〜3時",
    "4〜7時",
    "8〜11時",
    "12〜15時",
    "16〜19時",
    "20〜23時"
  ];

  const hourCounts = Array(6).fill(0);

  sessions.forEach(session => {
    const hour = new Date(session.started_at).getHours();
    hourCounts[Math.floor(hour / 4)]++;
  });

  renderBarChart("hour-chart", hourLabels, hourCounts);

  // 配信履歴
  const sessionList = document.getElementById("session-list");

  if (!sessions.length) {
    sessionList.innerHTML = `
      <p class="message">
        この期間の配信記録はまだありません。<br>
        データ蓄積後にここへ表示されます。
      </p>
    `;
  } else {
    sessionList.innerHTML = sessions.map(session => {
      const start = new Date(session.started_at);
      const end = new Date(session.ended_at);

      return `<div class="session-item">
        <div>
          <div class="session-date">
            ${escapeHtml(start.toLocaleDateString("ja-JP"))}
          </div>
          <div class="checked">
            ${escapeHtml(start.toLocaleTimeString("ja-JP", {
              hour: "2-digit",
              minute: "2-digit"
            }))} 〜 ${escapeHtml(end.toLocaleTimeString("ja-JP", {
              hour: "2-digit",
              minute: "2-digit"
            }))}
          </div>
        </div>
        <div class="session-duration">
          ${formatDuration(getSessionDuration(session))}
        </div>
      </div>`;
    }).join("");
  }

  const record = getCreatorHistoryRecord(selectedCreator);

  const updated = historyData.updated_at
    ? new Date(historyData.updated_at).toLocaleString("ja-JP")
    : "未記録";

  document.getElementById("history-updated").textContent =
    `履歴更新：${updated}` +
    (record?.active_session ? " ・ 現在の配信を記録中" : "");
}

async function loadData(showMessage = true) {
  if (isLoading) return;

  isLoading = true;

  const button = document.getElementById("refresh");
  const originalText = button.textContent;

  button.disabled = true;
  button.textContent = "更新中…";

  try {
    const [statusResponse, historyResponse] = await Promise.all([
      fetch(`${STATUS_URL}?t=${Date.now()}`, { cache: "no-store" }),
      fetch(`${HISTORY_URL}?t=${Date.now()}`, { cache: "no-store" })
    ]);

    if (!statusResponse.ok) {
      throw new Error(`status.json HTTP ${statusResponse.status}`);
    }

    if (!historyResponse.ok) {
      throw new Error(`history.json HTTP ${historyResponse.status}`);
    }

    const data = await statusResponse.json();
    const history = await historyResponse.json();

    if (!Array.isArray(data.creators)) {
      throw new Error("データ形式が正しくありません");
    }

    creators = data.creators;
    historyData = history;

    // メンバー一覧の読み込み後にギフト履歴も再照合
if (Array.isArray(allGiftRecords) && allGiftRecords.length) {
  allGiftRecords = allGiftRecords.map(normalizeGiftRecord);
}

    const generatedAt = data.generated_at
      ? new Date(data.generated_at).toLocaleString("ja-JP")
      : "不明";

    document.getElementById("updated").textContent =
      `公開データ生成：${generatedAt} ・ ${creators.length}人`;

    render();

    if (selectedCreator) {
      const latestCreator = creators.find(
  c => c.member_id && c.member_id === selectedCreator.member_id
) || creators.find(
  c => c.username === selectedCreator.username
);

      if (latestCreator) {
        selectedCreator = latestCreator;
        showDetailPage(latestCreator.username);
      } else {
        showListPage();
      }
    }

  } catch (error) {
    document.getElementById("updated").textContent =
      "更新に失敗しました。時間をおいて再度お試しください。";

    if (showMessage && creators.length === 0) {
      document.getElementById("creator-list").innerHTML =
        `<p class="message">
          データ取得エラー：${escapeHtml(error.message)}<br>
          status.jsonとhistory.jsonを確認してください。
        </p>`;
    }

  } finally {
    button.disabled = false;
    button.textContent = originalText;
    isLoading = false;
  }
}

// クリエイター枠をタップ
document.getElementById("creator-list").addEventListener("click", event => {
  // TikTok IDのリンクを押した場合は詳細ページへ移動しない
  if (event.target.closest(".creator-id a")) return;

  const card = event.target.closest(".creator[data-username]");

  if (card) {
    showDetailPage(card.dataset.username);
  }
});

// キーボード操作にも対応
document.getElementById("creator-list").addEventListener("keydown", event => {
  if (event.key !== "Enter" && event.key !== " ") return;

  const card = event.target.closest(".creator[data-username]");

  if (card) {
    event.preventDefault();
    showDetailPage(card.dataset.username);
  }
});

// 一覧へ戻る
document.getElementById("back-button").addEventListener("click", showListPage);

// 分析期間の切り替え
document.querySelectorAll("[data-period]").forEach(button => {
  button.addEventListener("click", () => {
    selectedPeriod = button.dataset.period;

    document.querySelectorAll("[data-period]").forEach(item => {
      item.classList.toggle("selected", item === button);
    });

    renderAnalytics();
  });
});

// 手動更新
document.getElementById("refresh").addEventListener("click", () => {
  loadData();
});

// 検索
document.getElementById("search").addEventListener("input", render);

// 最初の読み込み
loadData();

// 60秒ごとに公開データを再取得
setInterval(() => {
  loadData(false);
}, 60 * 1000);




// ==============================
// ギフト分析
// ==============================

const GIFT_URL = "./gift_logs/events.jsonl";
const GIFT_BACKUP_URL = "./gift_logs/events_backup_20261210.jsonl";

const giftPage = document.getElementById("gift-page");
const listPage = document.getElementById("list-page");
const detailPage = document.getElementById("detail-page");

const giftHistory = document.getElementById("gift-history");
const giftRanking = document.getElementById("gift-ranking");
const giftSenderRanking = document.getElementById("gift-sender-ranking");

// 日本語表示用辞書
// 未登録のギフトは元の英語名で表示
const GIFT_NAMES_JA = {
  "Rose": "バラ",
  "Heart Me": "ハートミー"
};

// HTML表示用の安全処理
function giftEscapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

// ギフト名を日本語に変換
function translateGiftName(name) {
  return GIFT_NAMES_JA[name] || name || "不明なギフト";
}

// 日本時間の日付を取得
function getJapanDate(timestamp) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(timestamp));
}

// 今日の日付
function getTodayJapan() {
  return getJapanDate(new Date());
}

// 日本時間で日時を表示
function formatGiftDate(timestamp) {
  if (!timestamp) return "日時不明";

  return new Date(timestamp).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

// 贈り主を識別するキー
function getGiftSenderId(item) {
  return String(item.sender_username || item.sender_name || "不明");
}

// ギフト記録を固定メンバーIDに対応させる
function normalizeGiftRecord(item) {
  let creator = creators.find(
    c => c.member_id &&
      c.member_id === item.creator_member_id
  );

  if (!creator) {
    const username = String(item.creator_username || "")
      .replace(/^@/, "")
      .toLowerCase();

    creator = creators.find(c => {
      const aliases = [
        c.username,
        ...(c.previous_usernames || [])
      ];

      return aliases.some(alias =>
        String(alias || "").replace(/^@/, "").toLowerCase() === username
      );
    });
  }

  if (!creator) return item;

  return {
   ...item,
   creator_member_id: creator.member_id || item.creator_member_id,
   creator_name: creator.name || item.creator_name
　};
}

// ギフト詳細履歴の共通表示
function renderGiftHistoryItem(item) {
  const giftName = translateGiftName(item.gift_name);
  const count = Number(item.gift_count) || 0;
  const diamonds = item.gift_total_diamonds;

  const diamondText = diamonds !== null &&
    diamonds !== undefined
    ? `合計ダイヤ相当：${Number(diamonds).toLocaleString()}`
    : "ダイヤ情報なし";

  return `
    <div class="session-item">
      <div>
        <div class="session-date">
          ${giftEscapeHtml(giftName)} ×${count}
        </div>
        <div class="creator-id">
          ${giftEscapeHtml(item.sender_name || "不明")}
          → ${giftEscapeHtml(
            item.creator_name || item.creator_username || "不明"
          )}
        </div>
        <div class="creator-id">
          ${giftEscapeHtml(diamondText)}
        </div>
        <div class="creator-id">
          ${giftEscapeHtml(formatGiftDate(item.timestamp))}
        </div>
      </div>
    </div>
  `;
}

// 贈り主ごとの詳細履歴を表示
let selectedGiftSenderId = null;

function renderSenderGiftDetail(records) {
  const detail = document.getElementById("gift-sender-detail");
  const title = document.getElementById("gift-sender-detail-title");
  const list = document.getElementById("gift-sender-detail-list");

  if (!detail || !title || !list || !selectedGiftSenderId) return;

  const senderRecords = records
    .filter(item => getGiftSenderId(item) === selectedGiftSenderId)
    .sort((a, b) =>
      new Date(b.timestamp).getTime() -
      new Date(a.timestamp).getTime()
    );

  const senderName =
    senderRecords[0]?.sender_name ||
    selectedGiftSenderId;

  title.textContent = `${senderName} のギフト詳細履歴`;

  if (!senderRecords.length) {
    list.innerHTML =
      '<p class="message">この日のギフト記録はありません</p>';
    return;
  }

  list.innerHTML = senderRecords
    .map(renderGiftHistoryItem)
    .join("");
}

// 分析画面の追加パーツ
function setupGiftInterface() {
  const analytics = giftPage.querySelector(".analytics");
  const statsGrid = giftPage.querySelector(".stats-grid");

  if (!analytics || !statsGrid) return;

  // 日付選択欄
  if (!document.getElementById("gift-date")) {
    const dateArea = document.createElement("div");
    dateArea.className = "gift-date-area";
    dateArea.innerHTML = `
      <label for="gift-date">📅 集計する日付</label>
      <input type="date" id="gift-date" value="${getTodayJapan()}">
    `;
    analytics.insertBefore(dateArea, statsGrid);
  }

  // 合計ダイヤカード
  if (!document.getElementById("gift-diamonds")) {
    statsGrid.insertAdjacentHTML("beforeend", `
      <article class="stat-card">
        <span>合計ダイヤ相当</span>
        <strong id="gift-diamonds">0</strong>
      </article>
    `);
  }

  // タブ切り替え
  if (!document.getElementById("gift-tabs")) {
    const tabs = document.createElement("div");
    tabs.id = "gift-tabs";
    tabs.className = "gift-tabs";
    tabs.innerHTML = `
      <button type="button" data-gift-tab="ranking">ギフト種類別</button>
      <button type="button" data-gift-tab="senders">贈り主別</button>
      <button type="button" data-gift-tab="history">ギフト詳細履歴</button>
    `;

    analytics.insertBefore(
      tabs,
      giftRanking.closest(".chart-card")
    );
  }

  // 贈り主専用履歴画面
  if (!document.getElementById("gift-sender-detail")) {
    const senderDetail = document.createElement("section");
    senderDetail.id = "gift-sender-detail";
    senderDetail.className = "chart-card";
    senderDetail.dataset.giftPanel = "sender-detail";
    senderDetail.hidden = true;

    senderDetail.innerHTML = `
      <button
        type="button"
        id="gift-sender-back"
        class="gift-sender-back"
      >
        ← 贈り主一覧に戻る
      </button>

      <h3 id="gift-sender-detail-title">
        贈り主のギフト詳細履歴
      </h3>

      <div id="gift-sender-detail-list"></div>
    `;

    document.getElementById("gift-tabs")
      .insertAdjacentElement("afterend", senderDetail);
  }

  // 各カードをタブに対応させる
  giftRanking.closest(".chart-card").dataset.giftPanel = "ranking";
  giftSenderRanking.closest(".chart-card").dataset.giftPanel = "senders";
  giftHistory.closest(".chart-card").dataset.giftPanel = "history";

  // タブ用スタイル
  if (!document.getElementById("gift-interface-style")) {
    const style = document.createElement("style");
    style.id = "gift-interface-style";
    style.textContent = `
      .gift-date-area {
        margin-bottom: 18px;
        padding: 16px;
        border: 1px solid var(--border-color, #39445b);
        border-radius: 14px;
        background: var(--card-bg, #182235);
      }

      .gift-date-area label {
        display: block;
        margin-bottom: 9px;
        font-weight: bold;
      }

      .gift-date-area input {
        display: block;
        width: 100%;
        max-width: 100%;
        min-width: 0;
        box-sizing: border-box;
        padding: 10px;
        border-radius: 9px;
        font-size: 16px;
        margin: 0;
      }

      .gift-tabs {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 7px;
        margin: 18px 0;
      }

      .gift-tabs button {
        padding: 12px 5px;
        border: 1px solid #76539d;
        border-radius: 10px;
        background: #202b40;
        color: inherit;
        font-size: 12px;
        font-weight: bold;
      }

      .gift-tabs button.active {
        background: #7048a8;
        border-color: #a98bd2;
        color: white;
      }

      .gift-tabs button:focus-visible {
        outline: 2px solid #d8b8ff;
        outline-offset: 2px;
      }

      .gift-sender-name {
        display: inline-block;
        padding: 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        font-weight: bold;
        text-align: left;
        cursor: pointer;
      }

      .gift-sender-name:focus-visible {
        outline: 2px solid #d8b8ff;
        outline-offset: 4px;
        border-radius: 3px;
      }

      .gift-sender-back {
        display: block;
        width: 100%;
        margin-bottom: 18px;
        padding: 12px;
        border: 1px solid #76539d;
        border-radius: 10px;
        background: #202b40;
        color: inherit;
        font-size: 14px;
        font-weight: bold;
        text-align: left;
      }

      #gift-sender-detail-title {
        margin-bottom: 16px;
      }
    `;

    document.head.appendChild(style);
  }

  // 日付変更イベント（二重登録防止）
  const dateInput = document.getElementById("gift-date");

  if (dateInput.dataset.bound !== "true") {
    dateInput.addEventListener("change", loadGiftData);
    dateInput.dataset.bound = "true";
  }

  // タブ変更イベント（二重登録防止）
  document.querySelectorAll("[data-gift-tab]").forEach(button => {
    if (button.dataset.bound === "true") return;

    button.addEventListener("click", () => {
      showGiftTab(button.dataset.giftTab);
    });

    button.dataset.bound = "true";
  });

  // 贈り主の名前をタップしたとき
  if (giftSenderRanking.dataset.bound !== "true") {
    giftSenderRanking.addEventListener("click", event => {
      const button = event.target.closest(".gift-sender-name");
      if (!button) return;

      selectedGiftSenderId = button.dataset.senderId;
      showGiftSenderDetail();
    });

    giftSenderRanking.dataset.bound = "true";
  }

  // 贈り主詳細から一覧へ戻る
  const backButton = document.getElementById("gift-sender-back");

  if (backButton && backButton.dataset.bound !== "true") {
    backButton.addEventListener("click", () => {
      selectedGiftSenderId = null;
      showGiftTab("senders");
    });

    backButton.dataset.bound = "true";
  }

  showGiftTab("ranking");
}

// タブ表示切り替え
function showGiftTab(tabName) {
  selectedGiftSenderId = null;

  document.querySelectorAll("[data-gift-panel]").forEach(panel => {
    panel.hidden = panel.dataset.giftPanel !== tabName;
  });

  document.querySelectorAll("[data-gift-tab]").forEach(button => {
    const active = button.dataset.giftTab === tabName;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

// 贈り主専用画面を表示
function showGiftSenderDetail() {
  document.querySelectorAll("[data-gift-panel]").forEach(panel => {
    panel.hidden = panel.dataset.giftPanel !== "sender-detail";
  });

  document.querySelectorAll("[data-gift-tab]").forEach(button => {
    const active = button.dataset.giftTab === "senders";
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  const dateInput = document.getElementById("gift-date");

  if (dateInput) {
    renderGiftData();
  }

  document.getElementById("gift-sender-detail").scrollIntoView();
}

// ギフトデータ
let allGiftRecords = [];

// ギフト分析画面を開く
document.getElementById("gift-open-button").addEventListener("click", () => {
  listPage.hidden = true;
  detailPage.hidden = true;
  giftPage.hidden = false;

  setupGiftInterface();
  loadGiftData();

  window.scrollTo(0, 0);
});

// LIVE一覧へ戻る
document.getElementById("gift-back-button").addEventListener("click", () => {
  giftPage.hidden = true;
  detailPage.hidden = true;
  listPage.hidden = false;

  window.scrollTo(0, 0);
});


// GitHubから旧形式・新形式のギフトデータを読み込む
async function loadGiftData() {
  const requestId = (loadGiftData.requestId || 0) + 1;
  loadGiftData.requestId = requestId;

  giftHistory.innerHTML =
    '<p class="message">ギフトデータを読み込んでいます…</p>';

  try {
    const dateInput = document.getElementById("gift-date");
    const selectedDate = dateInput?.value;

    
if (!selectedDate) {
  throw new Error("日付が選択されていません");
}

// メンバー一覧がまだ読み込まれていない場合は取得する
if (!Array.isArray(creators) || creators.length === 0) {
  const statusResponse = await fetch(
    `${STATUS_URL}?t=${Date.now()}`,
    { cache: "no-store" }
  );

  if (!statusResponse.ok) {
    throw new Error(`メンバー一覧 HTTP ${statusResponse.status}`);
  }

  const statusData = await statusResponse.json();

  if (!Array.isArray(statusData.creators) ||
      statusData.creators.length === 0) {
    throw new Error("メンバー一覧が空です");
  }

  creators = statusData.creators;
}

const day = selectedDate.replace(/-/g, "");


    // JSONLを読み込んでJSON配列にする
    function parseJsonl(text) {
      return text
        .split(/\r?\n/)
        .filter(line => line.trim())
        .map(line => {
          try {
            return JSON.parse(line);
          } catch (error) {
            console.warn("不正なギフト履歴をスキップ:", error);
            return null;
          }
        })
        .filter(item => item && typeof item === "object");
    }

    // 旧形式の履歴を読み込む
    async function fetchLegacyRecords() {
      const response = await fetch(
        `${GIFT_URL}?t=${Date.now()}`,
        { cache: "no-store" }
      );

      if (response.status === 404) {
        return [];
      }

      if (!response.ok) {
        throw new Error(`旧履歴 HTTP ${response.status}`);
      }

      return parseJsonl(await response.text());
    }

    // 新形式の日付・メンバー別履歴を読み込む
    async function fetchMemberRecords(creator) {
      if (!creator.member_id) {
        console.warn(
          "member_id がないためスキップ:",
          creator.username
        );
        return [];
      }

      const url =
        `./gift_logs/${day}/${encodeURIComponent(creator.member_id)}.jsonl?t=${Date.now()}`;

      const response = await fetch(url, {
        cache: "no-store"
      });

      // その日にギフトがなかったメンバー
      if (response.status === 404) {
        return [];
      }

      if (!response.ok) {
        throw new Error(
          `${creator.member_id} HTTP ${response.status}`
        );
      }

      return parseJsonl(await response.text());
    }

    // 旧履歴を読み込む
const legacyRecords = await fetchLegacyRecords();

// ダウンロード済みバックアップ履歴を読み込む
async function fetchBackupRecords() {
  const response = await fetch(
    `${GIFT_BACKUP_URL}?t=${Date.now()}`,
    { cache: "no-store" }
  );

  if (response.status === 404) {
    return [];
  }

  if (!response.ok) {
    throw new Error(`バックアップ履歴 HTTP ${response.status}`);
  }

  return parseJsonl(await response.text());
}

const backupRecords = await fetchBackupRecords();

        // creators.json から member_id を取得
    const configResponse = await fetch(
      `./creators.json?t=${Date.now()}`,
      { cache: "no-store" }
    );

    if (!configResponse.ok) {
      throw new Error(`creators.json HTTP ${configResponse.status}`);
    }

    const configData = await configResponse.json();

    if (!Array.isArray(configData.creators)) {
      throw new Error("creators.json の形式が正しくありません");
    }

    // status.json のメンバー情報に member_id を補完
    creators = creators.map(creator => {
      const configCreator = configData.creators.find(item =>
        item.username === creator.username ||
        (Array.isArray(item.previous_usernames) &&
          item.previous_usernames.includes(creator.username))
      );

      return {
        ...creator,
        member_id: creator.member_id || configCreator?.member_id,
        previous_usernames:
          creator.previous_usernames || configCreator?.previous_usernames || []
      };
    });

    // メンバー別のギフト履歴を並行取得
    const memberResults = await Promise.all(
      creators.map(fetchMemberRecords)
    );

    if (requestId !== loadGiftData.requestId) {
      return;
    }

    const newRecords = memberResults.flat();

    // record_id がある記録は重複を除外
    const combined = [];
    const seenIds = new Set();

    for (const item of [...legacyRecords, ...backupRecords, ...newRecords]) {
      const id = item.record_id;

      if (id) {
        if (seenIds.has(id)) {
          continue;
        }
        seenIds.add(id);
      }

      combined.push(item);
    }

    allGiftRecords = combined.map(normalizeGiftRecord);

    renderGiftData();
    console.log("【ギフト読込チェック】", {
  メンバー数: creators.length,
  メンバー別取得件数: memberResults.map((items, i) => ({
    member: creators[i].member_id,
    count: items.length
  })),
  新形式合計: newRecords.length,
  読込後合計: allGiftRecords.length
});

    console.log(
      "ギフト履歴読み込み完了:",
      "旧形式", legacyRecords.length,
      "バックアップ", backupRecords.length,
      "新形式", newRecords.length,
      "合計", allGiftRecords.length
    );

  } catch (error) {
    if (requestId !== loadGiftData.requestId) {
      return;
    }

    console.error("ギフトデータ取得エラー:", error);

    giftHistory.innerHTML =
      '<p class="message">ギフトデータを読み込めませんでした</p>';

    giftRanking.innerHTML =
      '<p class="message">データを確認できません</p>';

    giftSenderRanking.innerHTML =
      '<p class="message">データを確認できません</p>';
  }
}


// 選択した日付のデータを集計
function renderGiftData() {
  const dateInput = document.getElementById("gift-date");
  if (!dateInput) return;

  const selectedDate = dateInput.value;

  const records = allGiftRecords.filter(item => {
    if (!item.timestamp) return false;

    try {
      return getJapanDate(item.timestamp) === selectedDate;
    } catch {
      return false;
    }
  });

  const total = records.reduce(
    (sum, item) => sum + (Number(item.gift_count) || 0),
    0
  );

  const totalDiamonds = records.reduce(
    (sum, item) => {
      if (item.gift_total_diamonds !== null &&
          item.gift_total_diamonds !== undefined) {
        return sum + (Number(item.gift_total_diamonds) || 0);
      }

      return sum;
    },
    0
  );

  const gifts = {};
  const senders = {};

  records.forEach(item => {
    const originalName = item.gift_name || "不明なギフト";
    const giftName = translateGiftName(originalName);

    const senderName = item.sender_name || "不明";
    const senderId = getGiftSenderId(item);

    const count = Number(item.gift_count) || 0;
    const diamonds = Number(item.gift_total_diamonds) || 0;

    if (!gifts[giftName]) {
      gifts[giftName] = {
        count: 0,
        diamonds: 0
      };
    }

    gifts[giftName].count += count;
    gifts[giftName].diamonds += diamonds;

    if (!senders[senderId]) {
      senders[senderId] = {
        name: senderName,
        count: 0,
        diamonds: 0
      };
    }

    senders[senderId].count += count;
    senders[senderId].diamonds += diamonds;
  });

  // 集計カード
  document.getElementById("gift-total").textContent =
    total.toLocaleString();

  document.getElementById("gift-types").textContent =
    Object.keys(gifts).length.toLocaleString();

  document.getElementById("gift-senders").textContent =
    Object.keys(senders).length.toLocaleString();

  document.getElementById("gift-records").textContent =
    records.length.toLocaleString();

  document.getElementById("gift-diamonds").textContent =
    totalDiamonds.toLocaleString();

  // ギフト種類別ランキング
  const giftEntries = Object.entries(gifts)
    .sort((a, b) => b[1].count - a[1].count);

  if (!giftEntries.length) {
    giftRanking.innerHTML =
      '<p class="message">この日のギフト記録はありません</p>';
  } else {
    giftRanking.innerHTML = giftEntries.map(([name, data], index) => `
      <div class="session-item">
        <div>
          <div class="session-date">
            ${index + 1}. ${giftEscapeHtml(name)}
          </div>
          <div class="creator-id">
            合計ダイヤ相当：${data.diamonds.toLocaleString()}
          </div>
        </div>
        <strong class="session-duration">
          ${data.count.toLocaleString()} 個
        </strong>
      </div>
    `).join("");
  }

  // 贈り主別ランキング（ダイヤ数順）
  const senderEntries = Object.entries(senders)
    .sort((a, b) => b[1].diamonds - a[1].diamonds);

  if (!senderEntries.length) {
    giftSenderRanking.innerHTML =
      '<p class="message">この日の贈り主はいません</p>';
  } else {
    giftSenderRanking.innerHTML = senderEntries.map(
      ([senderId, data], index) => `
        <div class="session-item">
          <div>
            <div class="session-date">
              ${index + 1}.
              <button
                type="button"
                class="gift-sender-name"
                data-sender-id="${giftEscapeHtml(senderId)}"
              >
                ${giftEscapeHtml(data.name)}
              </button>
            </div>
            <div class="creator-id">
              合計ダイヤ相当：${data.diamonds.toLocaleString()}
            </div>
          </div>
          <strong class="session-duration">
            ${data.count.toLocaleString()} 個
          </strong>
        </div>
      `
    ).join("");
  }

  // 全体のギフト詳細履歴（従来どおり）
  if (!records.length) {
    giftHistory.innerHTML =
      '<p class="message">この日のギフト記録はありません</p>';
  } else {
    giftHistory.innerHTML = records
  .slice()
  .sort((a, b) =>
    new Date(b.timestamp).getTime() -
    new Date(a.timestamp).getTime()
  )
  .map(renderGiftHistoryItem)
  .join("");
  }

  // 贈り主を選択中なら、その人の履歴も更新
  if (selectedGiftSenderId) {
    renderSenderGiftDetail(records);
  }
}

