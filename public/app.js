const state = {
  dashboard: null,
  activeDeviceId: "mixer1TZ",
  drafts: new Map(),
  saving: new Set()
};

const elements = {
  tabs: document.querySelector("#mixerTabs"),
  summary: document.querySelector("#summary"),
  week: document.querySelector("#weekList"),
  mixerTitle: document.querySelector("#mixerTitle"),
  connection: document.querySelector("#connectionStatus"),
  refresh: document.querySelector("#refreshButton"),
  saveAll: document.querySelector("#saveAllButton"),
  toasts: document.querySelector("#toastRegion")
};

const timeOptions = Array.from({ length: 49 }, (_, slot) => {
  const hour = Math.floor(slot / 2);
  const minute = slot % 2 ? "30" : "00";
  return `${String(hour).padStart(2, "0")}:${minute}`;
});

function key(deviceId, dayIndex) { return `${deviceId}:${dayIndex}`; }
function cloneIntervals(intervals) { return intervals.map((item) => ({ ...item })); }
function activeDevice() { return state.dashboard.devices.find((device) => device.id === state.activeDeviceId); }

function toast(message, type = "info") {
  const item = document.createElement("div");
  item.className = `toast ${type}`;
  item.textContent = message;
  elements.toasts.append(item);
  setTimeout(() => item.remove(), 4200);
}

function setConnection(mode, text) {
  elements.connection.className = `connection ${mode}`;
  elements.connection.querySelector("span:last-child").textContent = text;
}

async function api(url, options) {
  const response = await fetch(url, { ...options, headers: { "content-type": "application/json", ...(options?.headers || {}) } });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload;
}

async function loadDashboard({ quiet = false } = {}) {
  if (!quiet) setConnection("", "Verbinde...");
  try {
    const dashboard = await api("/api/dashboard");
    state.dashboard = dashboard;
    setConnection("online", `Aktuell · ${new Date(dashboard.fetchedAt).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" })}`);
    render();
  } catch (error) {
    setConnection("error", "Nicht verbunden");
    if (!quiet) toast(error.message, "error");
    if (!state.dashboard) renderError(error.message);
  }
}

function renderError(message) {
  elements.summary.innerHTML = `<div class="metric"><span class="metric-label">Verbindung</span><strong class="metric-value inactive">Offline</strong></div>`;
  elements.week.innerHTML = `<div class="day-row"><div class="empty-day">${escapeHtml(message)}</div></div>`;
}

function render() {
  if (!state.dashboard) return;
  renderTabs();
  renderSummary();
  renderWeek();
  updateSaveAll();
}

function renderTabs() {
  elements.tabs.innerHTML = "";
  for (const device of state.dashboard.devices) {
    const button = document.createElement("button");
    button.className = "mixer-tab";
    button.type = "button";
    button.role = "tab";
    button.ariaSelected = String(device.id === state.activeDeviceId);
    button.textContent = device.label;
    button.addEventListener("click", () => {
      state.activeDeviceId = device.id;
      render();
    });
    elements.tabs.append(button);
  }
}

function temperature(value) {
  return Number.isFinite(value) ? `${value.toFixed(1).replace(".", ",")} °C` : "–";
}

function renderSummary() {
  const device = activeDevice();
  elements.mixerTitle.textContent = device.label;
  elements.summary.innerHTML = `
    <div class="metric"><span class="metric-label">Ist</span><strong class="metric-value">${temperature(device.actualTemperature)}</strong></div>
    <div class="metric"><span class="metric-label">Soll</span><strong class="metric-value">${temperature(device.targetTemperature)}</strong></div>
    <div class="metric"><span class="metric-label">Pumpe</span><strong class="metric-value ${device.pumpActive ? "active" : "inactive"}">${device.pumpActive ? "Aktiv" : "Aus"}</strong></div>
  `;
}

function draftFor(deviceId, day) {
  const draftKey = key(deviceId, day.dayIndex);
  if (!state.drafts.has(draftKey)) state.drafts.set(draftKey, cloneIntervals(day.intervals));
  return state.drafts.get(draftKey);
}

function selectFor(value, onChange, label) {
  const select = document.createElement("select");
  select.setAttribute("aria-label", label);
  for (const time of timeOptions) {
    const option = document.createElement("option");
    option.value = time;
    option.textContent = time;
    option.selected = time === value;
    select.append(option);
  }
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

function isDirty(deviceId, day) {
  return JSON.stringify(draftFor(deviceId, day)) !== JSON.stringify(day.intervals);
}

function dayStatus(day, dirty) {
  if (state.saving.has(key(state.activeDeviceId, day.dayIndex)) || day.transaction?.status === "pending") return ["is-pending", "Wird bestätigt", "pending-label"];
  if (dirty) return ["is-dirty", "Nicht gespeichert", "dirty-label"];
  if (day.transaction?.status === "confirmed") return ["is-confirmed", "Bestätigt", "confirmed-label"];
  if (day.intervals.length === 0) return ["", "Heizung aus", ""];
  return ["", `${day.intervals.length} ${day.intervals.length === 1 ? "Zeitfenster" : "Zeitfenster"}`, ""];
}

function renderWeek() {
  const device = activeDevice();
  elements.week.innerHTML = "";
  for (const day of device.week) {
    const draft = draftFor(device.id, day);
    const dirty = isDirty(device.id, day);
    const [rowClass, statusText, labelClass] = dayStatus(day, dirty);
    const row = document.createElement("article");
    row.className = `day-row ${rowClass}`;

    const title = document.createElement("div");
    title.className = "day-title";
    title.innerHTML = `<strong>${state.dashboard.days[day.dayIndex]}</strong><span class="${labelClass}">${statusText}</span>`;

    const intervalList = document.createElement("div");
    intervalList.className = "intervals";
    draft.forEach((interval, intervalIndex) => {
      const item = document.createElement("div");
      item.className = "interval";
      item.append(
        selectFor(interval.from, (value) => updateInterval(device.id, day.dayIndex, intervalIndex, "from", value), "Von"),
        Object.assign(document.createElement("span"), { className: "interval-separator", textContent: "–" }),
        selectFor(interval.to, (value) => updateInterval(device.id, day.dayIndex, intervalIndex, "to", value), "Bis")
      );
      const remove = document.createElement("button");
      remove.className = "remove-button";
      remove.type = "button";
      remove.title = "Zeitfenster entfernen";
      remove.setAttribute("aria-label", "Zeitfenster entfernen");
      remove.textContent = "×";
      remove.addEventListener("click", () => removeInterval(device.id, day.dayIndex, intervalIndex));
      item.append(remove);
      intervalList.append(item);
    });
    const add = document.createElement("button");
    add.className = "add-button";
    add.type = "button";
    add.innerHTML = `<span aria-hidden="true">＋</span><span>Zeitfenster</span>`;
    add.addEventListener("click", () => addInterval(device.id, day.dayIndex));
    intervalList.append(add);

    const actions = document.createElement("div");
    actions.className = "day-actions";
    const reset = document.createElement("button");
    reset.className = "icon-button";
    reset.type = "button";
    reset.title = "Änderungen verwerfen";
    reset.setAttribute("aria-label", "Änderungen verwerfen");
    reset.textContent = "↶";
    reset.disabled = !dirty;
    reset.addEventListener("click", () => resetDay(device.id, day));
    const save = document.createElement("button");
    save.className = "primary-button";
    save.type = "button";
    save.textContent = day.transaction?.status === "pending" ? "Prüft..." : "Speichern";
    save.disabled = !dirty || state.saving.has(key(device.id, day.dayIndex));
    save.addEventListener("click", () => saveDay(device.id, day.dayIndex));
    actions.append(reset, save);
    row.append(title, intervalList, actions);
    elements.week.append(row);
  }
}

function updateInterval(deviceId, dayIndex, intervalIndex, field, value) {
  const intervals = state.drafts.get(key(deviceId, dayIndex));
  intervals[intervalIndex][field] = value;
  renderWeek();
  updateSaveAll();
}

function removeInterval(deviceId, dayIndex, intervalIndex) {
  state.drafts.get(key(deviceId, dayIndex)).splice(intervalIndex, 1);
  renderWeek();
  updateSaveAll();
}

function addInterval(deviceId, dayIndex) {
  const intervals = state.drafts.get(key(deviceId, dayIndex));
  const last = intervals.at(-1);
  let from = last?.to || "12:00";
  let fromIndex = timeOptions.indexOf(from);
  if (fromIndex < 0 || fromIndex >= 48) { from = "12:00"; fromIndex = 24; }
  intervals.push({ from, to: timeOptions[fromIndex + 1] });
  renderWeek();
  updateSaveAll();
}

function resetDay(deviceId, day) {
  state.drafts.set(key(deviceId, day.dayIndex), cloneIntervals(day.intervals));
  renderWeek();
  updateSaveAll();
}

function validateIntervals(intervals) {
  const normalized = intervals.map((item) => ({ ...item, fromIndex: timeOptions.indexOf(item.from), toIndex: timeOptions.indexOf(item.to) }))
    .sort((a, b) => a.fromIndex - b.fromIndex);
  for (const item of normalized) if (item.toIndex <= item.fromIndex) throw new Error(`${item.from}–${item.to} ist kein gültiges Zeitfenster.`);
  for (let i = 1; i < normalized.length; i += 1) if (normalized[i].fromIndex < normalized[i - 1].toIndex) throw new Error("Zeitfenster dürfen sich nicht überschneiden.");
}

async function saveDay(deviceId, dayIndex) {
  const draftKey = key(deviceId, dayIndex);
  const intervals = cloneIntervals(state.drafts.get(draftKey));
  try { validateIntervals(intervals); } catch (error) { toast(error.message, "error"); return; }
  state.saving.add(draftKey);
  renderWeek();
  try {
    const payload = await api(`/api/schedules/${deviceId}/days/${dayIndex}`, { method: "PUT", body: JSON.stringify({ intervals }) });
    const device = state.dashboard.devices.find((item) => item.id === deviceId);
    const day = device.week.find((item) => item.dayIndex === dayIndex);
    day.intervals = intervals;
    day.transaction = payload.transaction;
    state.drafts.set(draftKey, cloneIntervals(intervals));
    toast(`${state.dashboard.days[dayIndex]} wird an ecoNET24 übertragen.`);
    watchTransaction(payload.transaction.id);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    state.saving.delete(draftKey);
    render();
  }
}

async function watchTransaction(transactionId) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    try {
      const transaction = await api(`/api/transactions/${encodeURIComponent(transactionId)}`);
      if (transaction.status === "confirmed") {
        toast("Zeitplan von ecoNET24 bestätigt.");
        await loadDashboard({ quiet: true });
        return;
      }
      if (transaction.status === "unconfirmed") {
        toast(transaction.message, "error");
        await loadDashboard({ quiet: true });
        return;
      }
    } catch { /* next poll */ }
  }
}

function updateSaveAll() {
  if (!state.dashboard) return;
  const device = activeDevice();
  const dirtyDays = device.week.filter((day) => isDirty(device.id, day));
  elements.saveAll.disabled = dirtyDays.length === 0;
  elements.saveAll.dataset.count = String(dirtyDays.length);
}

elements.refresh.addEventListener("click", () => loadDashboard());
elements.saveAll.addEventListener("click", async () => {
  const device = activeDevice();
  const dirtyDays = device.week.filter((day) => isDirty(device.id, day));
  for (const day of dirtyDays) await saveDay(device.id, day.dayIndex);
});

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}

elements.summary.innerHTML = `<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>`;
loadDashboard();
setInterval(() => loadDashboard({ quiet: true }), 60000);
