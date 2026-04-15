/**
 * CloudOps Central — Frontend ↔ FastAPI Integration Layer
 *
 * Drop this into your dashboard HTML in a <script> tag BEFORE your main script.
 * It replaces the in-memory ACCOUNTS/USERS arrays with real API calls.
 *
 * Set API_BASE to wherever your FastAPI server is running.
 */

const API_BASE = "http://127.0.0.1:8001";
let AUTH_TOKEN = null;

// ─── HTTP HELPER ──────────────────────────────────────────────────────────────
async function api(method, path, body = null, requiresAuth = true) {
  const headers = { "Content-Type": "application/json" };
  if (requiresAuth && AUTH_TOKEN) {
    headers["Authorization"] = `Bearer ${AUTH_TOKEN}`;
  }

  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${API_BASE}${path}`, opts);

  if (res.status === 401) {
    // Token expired — force re-login
    AUTH_TOKEN = null;
    doLogout();
    throw new Error("Session expired. Please sign in again.");
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `API error ${res.status}`);
  }

  return res.json();
}

// ─── AUTH ─────────────────────────────────────────────────────────────────────

/**
 * Replace your doLogin() with this version.
 * FastAPI uses form-encoded login (OAuth2PasswordRequestForm).
 */
async function doLoginAPI(username, password) {
  // FastAPI OAuth2 expects form data, not JSON
  const res = await fetch(`${API_BASE}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username, password }),
  });

  if (!res.ok) {
    throw new Error("Invalid credentials");
  }

  const data = await res.json();
  AUTH_TOKEN = data.access_token;

  // Persist token across page refreshes (optional)
  sessionStorage.setItem("cloudops_token", AUTH_TOKEN);

  return data; // { access_token, token_type, role, username, name }
}

function loadStoredToken() {
  const stored = sessionStorage.getItem("cloudops_token");
  if (stored) AUTH_TOKEN = stored;
  return !!stored;
}

function clearToken() {
  AUTH_TOKEN = null;
  sessionStorage.removeItem("cloudops_token");
}

// ─── ACCOUNTS ─────────────────────────────────────────────────────────────────

async function fetchAccounts(region = null) {
  const path = region && region !== "all"
    ? `/accounts?region=${encodeURIComponent(region)}`
    : "/accounts";
  const data = await api("GET", path);
  return data.accounts;
}

async function fetchAccountDetail(accountId) {
  return await api("GET", `/accounts/${accountId}`);
}

async function fetchServiceMetrics(accountId, service, timeRange = "6h", region = null) {
  const q = new URLSearchParams({ time_range: timeRange });
  if (region) q.set("region", region);
  return await api("GET", `/accounts/${accountId}/metrics/${service}?${q}`);
}

async function fetchAccountAlarms(accountId) {
  return await api("GET", `/accounts/${accountId}/alarms`);
}

async function fetchAllAlarms() {
  return await api("GET", "/alarms");
}

async function fetchAccountCosts(accountId) {
  return await api("GET", `/accounts/${accountId}/costs`);
}

// ─── ADMIN: ONBOARDING ────────────────────────────────────────────────────────

async function onboardAccountAPI(formData) {
  /**
   * formData shape:
   * {
   *   account_id, name, region, env, owner,
   *   role_arn, external_id, services: [],
   *   cpu_threshold, mem_threshold, alert_email, description
   * }
   */
  return await api("POST", "/admin/accounts/onboard", formData);
}

async function removeAccountAPI(accountId) {
  return await api("DELETE", `/admin/accounts/${accountId}`);
}

// ─── ADMIN: USERS ─────────────────────────────────────────────────────────────

async function fetchUsers() {
  return await api("GET", "/admin/users");
}

async function createUserAPI({ username, name, email, password, role, accounts = "all" }) {
  return await api("POST", "/admin/users", { username, name, email, password, role, accounts });
}

async function deleteUserAPI(username) {
  return await api("DELETE", `/admin/users/${username}`);
}

// ─── CHARTS: Convert API response to Chart.js format ─────────────────────────

/**
 * Takes the charts[] array from /metrics/:service and renders them
 * into the #svc-charts-grid element using Chart.js.
 *
 * Usage:
 *   const data = await fetchServiceMetrics(accountId, 'EC2', '6h');
 *   renderChartsFromAPI(data.charts, svc.color);
 */
function renderChartsFromAPI(charts, accentColor = "#38b6ff") {
  const grid = document.getElementById("svc-charts-grid");
  if (!grid) return;

  // Destroy old charts
  Object.values(svcCharts).forEach((c) => { try { c.destroy(); } catch (e) {} });
  svcCharts = {};

  grid.innerHTML = charts
    .map(
      (c) => `
    <div class="chart-card">
      <div class="chart-title">
        ${c.title}
        <span class="chart-value-badge">${c.latest}${c.unit}</span>
      </div>
      <canvas id="apichart-${c.id}"></canvas>
    </div>`
    )
    .join("");

  setTimeout(() => {
    charts.forEach((c) => {
      const ctx = document.getElementById(`apichart-${c.id}`);
      if (!ctx || !c.data.length) return;

      const maxVal = Math.max(...c.data);
      const color =
        c.title.toLowerCase().includes("error") || c.title.toLowerCase().includes("5xx")
          ? "#ff4d6a"
          : c.title.toLowerCase().includes("cpu") && maxVal > 70
          ? "#ff4d6a"
          : c.title.toLowerCase().includes("cpu") && maxVal > 50
          ? "#f0c040"
          : accentColor;

      svcCharts[c.id] = new Chart(ctx, {
        type: "line",
        data: {
          labels: c.labels,
          datasets: [
            {
              data: c.data,
              borderColor: color,
              borderWidth: 2,
              fill: true,
              backgroundColor: color + "18",
              tension: 0.4,
              pointRadius: 3,
              pointBackgroundColor: color,
              pointBorderColor: "transparent",
              pointHoverRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: "#0d1117",
              borderColor: "#1e2d3d",
              borderWidth: 1,
              titleColor: "#6b8299",
              bodyColor: "#c9d8e8",
              titleFont: { family: "JetBrains Mono", size: 10 },
              bodyFont: { family: "JetBrains Mono", size: 11 },
            },
          },
          scales: {
            x: {
              grid: { color: "#1e2d3d" },
              ticks: { color: "#3d5a73", font: { family: "JetBrains Mono", size: 9 }, maxTicksLimit: 7 },
            },
            y: {
              grid: { color: "#1e2d3d" },
              ticks: { color: "#3d5a73", font: { family: "JetBrains Mono", size: 9 } },
              beginAtZero: true,
            },
          },
        },
      });
    });
  }, 50);
}

// ─── POLLING ─────────────────────────────────────────────────────────────────

let pollingInterval = null;

function startPolling(intervalMs = 30000) {
  stopPolling();
  pollingInterval = setInterval(async () => {
    try {
      if (document.getElementById("page-overview").classList.contains("active")) {
        await renderOverview();
      }
    } catch (e) {
      console.warn("Polling error:", e);
    }
  }, intervalMs);
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}