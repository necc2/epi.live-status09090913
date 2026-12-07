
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

  const record = historyData.creators?.[selectedCreator.username];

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

  const record = historyData.creators?.[selectedCreator.username];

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

    const generatedAt = data.generated_at
      ? new Date(data.generated_at).toLocaleString("ja-JP")
      : "不明";

    document.getElementById("updated").textContent =
      `公開データ生成：${generatedAt} ・ ${creators.length}人`;

    render();

    if (selectedCreator) {
      const latestCreator = creators.find(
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

const giftPage = document.getElementById("gift-page");
const listPage = document.getElementById("list-page");
const detailPage = document.getElementById("detail-page");

document.getElementById("gift-open-button").addEventListener("click", () => {
  listPage.hidden = true;
  detailPage.hidden = true;
  giftPage.hidden = false;
  loadGiftData();
  window.scrollTo(0, 0);
});

document.getElementById("gift-back-button").addEventListener("click", () => {
  giftPage.hidden = true;
  detailPage.hidden = true;
  listPage.hidden = false;
  window.scrollTo(0, 0);
});

async function loadGiftData() {
  const history = document.getElementById("gift-history");
  const ranking = document.getElementById("gift-ranking");
  const senderRanking = document.getElementById("gift-sender-ranking");

  try {
    const response = await fetch(`${GIFT_URL}?t=${Date.now()}`, {
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const text = await response.text();

    const records = text
      .split(/\r?\n/)
      .filter(line => line.trim())
      .map(line => JSON.parse(line));

    const total = records.reduce(
      (sum, item) => sum + (Number(item.gift_count) || 0), 0
    );

    const gifts = {};
    const senders = {};

    records.forEach(item => {
      const giftName = item.gift_name || "不明なギフト";
      const senderName = item.sender_name || "不明";

      gifts[giftName] = (gifts[giftName] || 0) +
        (Number(item.gift_count) || 0);

      senders[senderName] = (senders[senderName] || 0) +
        (Number(item.gift_count) || 0);
    });

    document.getElementById("gift-total").textContent = total.toLocaleString();
    document.getElementById("gift-types").textContent = Object.keys(gifts).length;
    document.getElementById("gift-senders").textContent = Object.keys(senders).length;
    document.getElementById("gift-records").textContent = records.length.toLocaleString();

    const renderRanking = (data) => {
      const entries = Object.entries(data)
        .sort((a, b) => b[1] - a[1]);

      if (!entries.length) {
        return '<p class="message">まだ記録がありません</p>';
      }

      return entries.map(([name, count], index) => `
        <div class="session-item">
          <span class="session-date">${index + 1}. ${escapeHtml(name)}</span>
          <strong class="session-duration">${count.toLocaleString()} 個</strong>
        </div>
      `).join("");
    };

    ranking.innerHTML = renderRanking(gifts);
    senderRanking.innerHTML = renderRanking(senders);

    if (!records.length) {
      history.innerHTML = '<p class="message">まだギフト記録がありません</p>';
      return;
    }

    history.innerHTML = records.slice().reverse().map(item => {
      const date = item.timestamp
        ? new Date(item.timestamp).toLocaleString("ja-JP")
        : "日時不明";

      return `
        <div class="session-item">
          <div>
            <div class="session-date">${escapeHtml(item.gift_name || "不明なギフト")} ×${Number(item.gift_count) || 0}</div>
            <div class="creator-id">
              ${escapeHtml(item.sender_name || "不明")}
              → ${escapeHtml(item.creator_name || item.creator_username || "不明")}
            </div>
            <div class="creator-id">${escapeHtml(date)}</div>
          </div>
        </div>
      `;
    }).join("");

  } catch (error) {
    console.error("ギフトデータ取得エラー:", error);
    history.innerHTML = '<p class="message">ギフトデータを読み込めませんでした</p>';
    ranking.innerHTML = '<p class="message">データを確認できません</p>';
    senderRanking.innerHTML = '<p class="message">データを確認できません</p>';
  }
}
