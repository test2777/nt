const DEFAULT_API_BASE = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v0002/";
const APP_ID = 550470;
const AUTO_REFRESH_MS = 15 * 60 * 1000;

let MAIN_CATEGORY_RULES = [];
let EVENT_TYPE_RULES = [];
let CATEGORY_ORDER = [];

const elements = {
  table: document.getElementById("eventTable"),
  status: document.getElementById("statusMsg"),
  lastUpdated: document.getElementById("lastUpdated"),
  countSelect: document.getElementById("countSelect"),
  eventTypeFilter: document.getElementById("eventTypeFilter"),
  categoryFilter: document.getElementById("categoryFilter"),
  refreshBtn: document.getElementById("refreshBtn"),
  calendarGrid: document.getElementById("calendarGrid"),
  monthLabel: document.getElementById("monthLabel"),
  prevMonth: document.getElementById("prevMonth"),
  nextMonth: document.getElementById("nextMonth"),
};

let currentMonth = new Date();
let cachedEvents = [];
let activeCategory = "All";
let activeEventType = "All";

function formatDate(date) {
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatTime(date) {
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function cleanExcerpt(text) {
  if (!text) return "";
  return text
    .replace(/\{STEAM_CLAN_IMAGE\}\/\S+/g, "")
    .replace(/\[\/?.*?\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function categoryClass(category) {
  return `tag tag-${category.toLowerCase().replace(/\s+/g, "-")}`;
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function normalizeForMatch(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreKeyword(tokens, joined, keyword) {
  const normalized = normalizeForMatch(keyword);
  if (!normalized) return 0;

  if (normalized.includes("+")) {
    const parts = normalized.split("+").map((part) => normalizeForMatch(part));
    const allPresent = parts.every((part) => tokens.includes(part));
    return allPresent ? 4 : 0;
  }

  if (normalized.includes(" ")) {
    if (joined.includes(normalized)) {
      return 5;
    }
    const words = normalized.split(" ").filter(Boolean);
    const allPresent = words.every((word) => tokens.includes(word));
    return allPresent ? 3 : 0;
  }

  if (tokens.includes(normalized)) {
    return 2;
  }
  return tokens.some((token) => token.startsWith(normalized)) ? 1 : 0;
}

function scoreRules(tokens, joined, rules) {
  let best = { name: null, score: 0 };
  rules.forEach((rule) => {
    let score = 0;
    rule.keywords.forEach((keyword) => {
      score += scoreKeyword(tokens, joined, keyword);
    });

    if (score > best.score) {
      best = { name: rule.name, score };
    }
  });

  return best;
}

function scoreRuleByName(tokens, joined, rules, name) {
  const rule = rules.find((entry) => entry.name === name);
  if (!rule) return 0;
  return rule.keywords.reduce((sum, keyword) => sum + scoreKeyword(tokens, joined, keyword), 0);
}

function matchRules(tokens, joined, rules) {
  return rules
    .map((rule) => {
      let score = 0;
      rule.keywords.forEach((keyword) => {
        score += scoreKeyword(tokens, joined, keyword);
      });
      return { name: rule.name, score };
    })
    .filter((rule) => rule.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((rule) => rule.name);
}

function categorizeEvent(titleText, bodyText) {
  const combinedText = `${titleText || ""} ${bodyText || ""}`.trim();
  if (!combinedText) return { mainCategory: "Event", eventTypes: [] };

  const titleTokens = tokenize(titleText || "");
  const titleJoined = titleTokens.join(" ");
  const tokens = tokenize(combinedText);
  const joined = tokens.join(" ");
  const isPatchNotes = titleJoined.includes("patch notes");

  const titleMatch = scoreRules(titleTokens, titleJoined, MAIN_CATEGORY_RULES);
  const bodyMatch = scoreRules(tokens, joined, MAIN_CATEGORY_RULES);
  const mainMatch = titleMatch.score > 0 ? titleMatch : bodyMatch;
  let mainCategory = mainMatch.score > 0 ? mainMatch.name : "Event";
  const discountScore =
    scoreRuleByName(titleTokens, titleJoined, MAIN_CATEGORY_RULES, "Discount") ||
    scoreRuleByName(tokens, joined, MAIN_CATEGORY_RULES, "Discount");

  if (discountScore > 0 && mainCategory === "NosMall") {
    mainCategory = "Discount";
  }

  const eventTypes = isPatchNotes ? [] : matchRules(tokens, joined, EVENT_TYPE_RULES);
  const uniqueEventTypes = eventTypes.length ? eventTypes : [];

  const filteredEventTypes = uniqueEventTypes.filter((type) => {
    if (type === "Event") {
      return false;
    }
    if (type === "EXP Boost") {
      return !uniqueEventTypes.includes("Fairy EXP");
    }
    if (type === "Upgrade Equipment") {
      const hasSpecializedUpgrade =
        uniqueEventTypes.includes("Fairy Upgrade") ||
        uniqueEventTypes.includes("Tattoo Upgrade") ||
        uniqueEventTypes.includes("Tattoo Event") ||
        uniqueEventTypes.includes("Rune Upgrade") ||
        uniqueEventTypes.includes("Specialist Upgrade") ||
        uniqueEventTypes.includes("Perfection Upgrade") ||
        uniqueEventTypes.includes("Shell Upgrade") ||
        tokens.includes("fairy") ||
        tokens.includes("tattoo") ||
        tokens.includes("rune") ||
        tokens.includes("specialist") ||
        tokens.includes("perfection");
      return !hasSpecializedUpgrade;
    }
    if (type === "Tattoo Event") {
      return !uniqueEventTypes.includes("Tattoo Upgrade");
    }
    if (type === "Partner Skill Event") {
      return !uniqueEventTypes.includes("Partner Fusion");
    }
    if (type === "Specialist Upgrade") {
      return !uniqueEventTypes.includes("Partner Fusion");
    }
    if (type === "Rarity Upgrade") {
      return !uniqueEventTypes.includes("EXP Boost");
    }
    return true;
  });

  if (mainCategory !== "Event" && mainCategory !== "NosVersary") {
    return { mainCategory, eventTypes: [] };
  }

  return { mainCategory, eventTypes: filteredEventTypes };
}

function setStatus(message) {
  elements.status.textContent = message;
}

function setLastUpdated(date) {
  elements.lastUpdated.textContent = `${formatDate(date)} ${formatTime(date)}`;
}

function filterItems(items) {
  let filtered = items;

  if (activeCategory !== "All") {
    filtered = filtered.filter((item) => item.mainCategory === activeCategory);
  }

  if (activeEventType !== "All") {
    filtered = filtered.filter((item) => item.eventTypes.includes(activeEventType));
  }

  return filtered;
}

function applyFilters() {
  const filtered = filterItems(cachedEvents);
  renderTable(filtered);
  renderCalendar(filtered);
}

function renderTable(items) {
  elements.table.textContent = "";

  if (!items.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.textContent = "No events found.";
    row.appendChild(cell);
    elements.table.appendChild(row);
    return;
  }

  items.forEach((item) => {
    const row = document.createElement("tr");

    const dateCell = document.createElement("td");
    dateCell.textContent = formatDate(item.date);

    const titleCell = document.createElement("td");
    const title = document.createElement("div");
    title.textContent = item.title;
    const excerpt = document.createElement("div");
    excerpt.className = "subtext";
    if (!item.isPatchNotes) {
      excerpt.textContent = item.excerpt;
    }
    titleCell.appendChild(title);
    titleCell.appendChild(excerpt);

    const categoryCell = document.createElement("td");
    const categoryTag = document.createElement("span");
    categoryTag.className = categoryClass(item.mainCategory);
    categoryTag.textContent = item.mainCategory;
    categoryCell.appendChild(categoryTag);

    const eventCell = document.createElement("td");
    if (item.eventTypes.length) {
      item.eventTypes.forEach((type) => {
        const eventTag = document.createElement("span");
        eventTag.className = categoryClass(type);
        eventTag.textContent = type;
        eventCell.appendChild(eventTag);
      });
    } else {
      eventCell.textContent = "—";
    }

    const linkCell = document.createElement("td");
    const link = document.createElement("a");
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "Open";
    linkCell.appendChild(link);

    row.appendChild(dateCell);
    row.appendChild(titleCell);
    row.appendChild(categoryCell);
    row.appendChild(eventCell);
    row.appendChild(linkCell);

    elements.table.appendChild(row);
  });
}

function renderCalendar(items) {
  const base = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1);
  const startDay = base.getDay();
  const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const prevMonthDays = new Date(base.getFullYear(), base.getMonth(), 0).getDate();

  elements.calendarGrid.textContent = "";
  elements.monthLabel.textContent = base.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  const eventsByDate = items.reduce((acc, item) => {
    const key = localDateKey(item.date);
    acc[key] = acc[key] || [];
    acc[key].push(item);
    return acc;
  }, {});

  const totalCells = Math.ceil((startDay + daysInMonth) / 7) * 7;

  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - startDay + 1;
    const cell = document.createElement("div");
    cell.className = "day";

    let displayDay = dayOffset;
    let displayMonth = base.getMonth();
    let displayYear = base.getFullYear();

    if (dayOffset <= 0) {
      displayDay = prevMonthDays + dayOffset;
      displayMonth -= 1;
      cell.classList.add("muted");
    } else if (dayOffset > daysInMonth) {
      displayDay = dayOffset - daysInMonth;
      displayMonth += 1;
      cell.classList.add("muted");
    }

    if (displayMonth < 0) {
      displayMonth = 11;
      displayYear -= 1;
    }
    if (displayMonth > 11) {
      displayMonth = 0;
      displayYear += 1;
    }

    const cellDate = new Date(displayYear, displayMonth, displayDay);
    const key = localDateKey(cellDate);
    const events = eventsByDate[key] || [];

    const dayLabel = document.createElement("strong");
    dayLabel.textContent = displayDay;

    cell.appendChild(dayLabel);

    if (events.length) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = `${events.length} event${events.length > 1 ? "s" : ""}`;
      cell.appendChild(badge);

      events.slice(0, 2).forEach((event) => {
      const title = document.createElement("div");
      title.className = "event-title";
      const primaryTag =
        event.eventTypes.length > 0
          ? event.eventTypes[0]
            : event.mainCategory === "Event"
            ? "Event"
            : event.mainCategory;
        const extraCount =
          event.eventTypes.length > 1 ? ` +${event.eventTypes.length - 1}` : "";
      const tag = document.createElement("span");
      tag.className = categoryClass(primaryTag);
      tag.textContent = `${primaryTag}${extraCount}`;
      title.appendChild(tag);
      title.appendChild(document.createTextNode(event.title));
      cell.appendChild(title);
    });
    }

    elements.calendarGrid.appendChild(cell);
  }
}

function normalizeItems(items) {
  return items
    .map((item) => {
      const date = new Date(item.date * 1000);
      const titleText = item.title || "";
      const bodyText = item.contents || "";
      return {
        id: item.gid,
        title: item.title || "Untitled",
        url: item.url,
        date,
        excerpt: cleanExcerpt(item.contents),
        isPatchNotes: titleText.toLowerCase().includes("patch notes"),
        ...categorizeEvent(titleText, bodyText),
      };
    })
    .sort((a, b) => b.date - a.date);
}

function buildRequestUrls(count) {
  const maxlength = 0;
  const directUrl = `${DEFAULT_API_BASE}?appid=${APP_ID}&count=${count}&maxlength=${maxlength}&format=json`;

  if (location.origin === "null") {
    return [directUrl];
  }

  const proxyUrl = `${location.origin}/steam-news?count=${count}&maxlength=${maxlength}`;
  return [proxyUrl, directUrl];
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Steam API error: ${response.status}`);
  }
  return response.json();
}

async function fetchFromUrls(urls) {
  let lastError = null;
  for (const url of urls) {
    try {
      const data = await fetchJson(url);
      return { data, source: url };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Unable to load Steam news.");
}

async function loadNews() {
  const count = Number(elements.countSelect.value);
  const urls = buildRequestUrls(count);

  setStatus("Loading Steam news...");

  try {
    const result = await fetchFromUrls(urls);
    const items = result.data?.appnews?.newsitems ?? [];
    cachedEvents = normalizeItems(items);

    applyFilters();
    setLastUpdated(new Date());
    setStatus(
      result.source.includes("/steam-news")
        ? "Live data loaded via local proxy."
        : "Live data loaded from Steam."
    );
  } catch (error) {
    setStatus("Unable to load Steam news. If this persists, run the local proxy.");
    console.error(error);
  }
}

function shiftMonth(delta) {
  currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + delta, 1);
  renderCalendar(filterItems(cachedEvents));
}

function buildCategoryOptions() {
  elements.categoryFilter.textContent = "";

  CATEGORY_ORDER.forEach((name) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    elements.categoryFilter.appendChild(option);
  });
}

function buildEventTypeOptions() {
  elements.eventTypeFilter.textContent = "";
  const optionAll = document.createElement("option");
  optionAll.value = "All";
  optionAll.textContent = "All";
  elements.eventTypeFilter.appendChild(optionAll);

  EVENT_TYPE_RULES.forEach((rule) => {
    const option = document.createElement("option");
    option.value = rule.name;
    option.textContent = rule.name;
    elements.eventTypeFilter.appendChild(option);
  });
}

function wireEvents() {
  elements.refreshBtn.addEventListener("click", loadNews);
  elements.countSelect.addEventListener("change", loadNews);
  elements.categoryFilter.addEventListener("change", (event) => {
    activeCategory = event.target.value;
    applyFilters();
  });
  elements.eventTypeFilter.addEventListener("change", (event) => {
    activeEventType = event.target.value;
    applyFilters();
  });
  elements.prevMonth.addEventListener("click", () => shiftMonth(-1));
  elements.nextMonth.addEventListener("click", () => shiftMonth(1));
}

async function loadFilters() {
  try {
    const response = await fetch("filters.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("filters.json not found");
    }
    const data = await response.json();
    MAIN_CATEGORY_RULES = Array.isArray(data.mainCategories) ? data.mainCategories : [];
    EVENT_TYPE_RULES = Array.isArray(data.eventTypes) ? data.eventTypes : [];
    CATEGORY_ORDER = Array.isArray(data.categoryOrder)
      ? data.categoryOrder
      : ["All", "NosMall", "Discount", "Event"];
  } catch (error) {
    MAIN_CATEGORY_RULES = [];
    EVENT_TYPE_RULES = [];
    CATEGORY_ORDER = ["All", "NosMall", "Discount", "Event"];
  }
}

async function init() {
  await loadFilters();
  buildCategoryOptions();
  buildEventTypeOptions();
  wireEvents();
  loadNews();
  setInterval(loadNews, AUTO_REFRESH_MS);
}

init();
