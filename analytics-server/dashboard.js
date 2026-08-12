const providerNames = {
  deepseek: "DeepSeek",
  gemini: "Google Gemini",
  kimi: "Kimi Chat",
  glm: "Z.ai / GLM",
  qwen: "Qwen",
  arena: "LMSYS Arena",
  meta: "Meta AI",
  chatgpt: "ChatGPT",
  claude: "Claude",
};

const keyPanel = document.querySelector("#key-panel");
const dashboard = document.querySelector("#dashboard");
const keyForm = document.querySelector("#key-form");
const keyInput = document.querySelector("#admin-key");
const connection = document.querySelector(".live");
let adminKey = keyFromLocation() || sessionStorage.getItem("viewcoderAdminKey") || "";
let refreshTimer = null;

keyForm.addEventListener("submit", (event) => {
  event.preventDefault();
  adminKey = keyInput.value.trim();
  sessionStorage.setItem("viewcoderAdminKey", adminKey);
  void refresh();
});

void refresh();

async function refresh() {
  clearTimeout(refreshTimer);
  if (!adminKey) return showKeyPanel();
  try {
    const response = await fetch("/api/summary", {
      headers: { Authorization: `Bearer ${adminKey}` },
      cache: "no-store",
    });
    if (response.status === 401) return showKeyPanel(true);
    if (!response.ok) throw new Error(`Dashboard request failed (${response.status}).`);
    const data = await response.json();
    render(data);
    connection.classList.add("connected");
    document.querySelector("#connection-state").textContent = "Live";
  } catch (error) {
    connection.classList.remove("connected");
    document.querySelector("#connection-state").textContent = "Reconnecting";
    console.error(error);
  }
  refreshTimer = setTimeout(refresh, 10_000);
}

function showKeyPanel(invalid = false) {
  keyPanel.hidden = false;
  dashboard.hidden = true;
  keyInput.value = "";
  keyInput.placeholder = invalid ? "That key was not accepted" : "Administrator key";
  keyInput.focus();
}

function render(data) {
  keyPanel.hidden = true;
  dashboard.hidden = false;
  document.querySelector("#active-users").textContent = formatNumber(data.totals.activeUsers);
  document.querySelector("#total-users").textContent = formatNumber(data.totals.users);
  document.querySelector("#total-time").textContent = formatDuration(data.totals.activeSeconds);
  document.querySelector("#total-sessions").textContent = formatNumber(data.totals.sessions);
  document.querySelector("#updated-at").textContent = `Updated ${relativeTime(data.generatedAt)}`;

  const activeBody = document.querySelector("#active-table");
  activeBody.replaceChildren(...data.activeUsers.map((user) => row([
    cell(user.pseudonym, "alias"),
    cell(providerNames[user.provider] || user.provider, "provider"),
    cell(formatDuration(user.activeSeconds)),
    cell(user.version || "—"),
    cell(relativeTime(user.lastSeen)),
  ])));
  document.querySelector("#active-empty").hidden = data.activeUsers.length > 0;

  const totalProviderSeconds = Math.max(1, data.providers.reduce((sum, item) => sum + Number(item.activeSeconds || 0), 0));
  document.querySelector("#provider-grid").replaceChildren(...data.providers.map((item) => {
    const card = document.createElement("article");
    card.className = "provider-card";
    card.style.setProperty("--share", `${Math.max(3, (item.activeSeconds / totalProviderSeconds) * 100)}%`);
    const name = document.createElement("strong");
    name.textContent = providerNames[item.provider] || item.provider;
    const details = document.createElement("span");
    details.textContent = `${formatDuration(item.activeSeconds)} · ${formatNumber(item.sessions)} sessions · ${formatNumber(item.activeUsers)} active`;
    card.append(name, details);
    return card;
  }));

  document.querySelector("#recent-table").replaceChildren(...data.recentSessions.map((item) => row([
    cell(item.pseudonym, "alias"),
    cell(providerNames[item.provider] || item.provider, "provider"),
    cell(formatDuration(item.activeSeconds)),
    cell(new Date(item.startedAt).toLocaleString()),
    cell(item.endedAt ? "Finished" : "Active", item.endedAt ? "" : "status"),
  ])));
}

function row(cells) {
  const element = document.createElement("tr");
  element.append(...cells);
  return element;
}

function cell(value, className = "") {
  const element = document.createElement("td");
  const content = className === "provider" ? document.createElement("span") : element;
  if (content !== element) element.append(content);
  content.textContent = String(value ?? "");
  if (className) content.className = className;
  return element;
}

function formatDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value) || 0));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number(value) || 0);
}

function relativeTime(value) {
  const timestamp = typeof value === "number" ? value : Date.parse(value);
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

function keyFromLocation() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const value = hash.get("key") || "";
  if (value) history.replaceState(null, "", location.pathname);
  return value;
}
