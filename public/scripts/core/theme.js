// 主题：浅色、深色与跟随系统三种档位，选择结果存在本地。

import { el } from "./dom.js";
import { THEME_KEY, readStored, writeStored } from "./store.js";

const THEMES = [
  { id: "light", label: "浅色", icon: "浅色" },
  { id: "dark", label: "深色", icon: "深色" },
  { id: "system", label: "跟随系统", icon: "自动" },
];

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const themeColors = document.querySelectorAll('meta[name="theme-color"]');

function resolvedTheme(id) {
  if (id === "system") {
    return darkQuery.matches ? "dark" : "light";
  }
  return id;
}

function applyTheme(id) {
  const resolved = resolvedTheme(id);
  document.documentElement.dataset.theme = resolved;
  for (const meta of themeColors) {
    meta.content = resolved === "dark" ? "#0a0d13" : "#f1f4f9";
  }
  const theme = THEMES.find((item) => item.id === id) ?? THEMES[0];
  el.themeToggle.textContent = theme.icon;
  el.themeToggle.title = `主题：${theme.label}`;
}

function currentTheme() {
  const stored = readStored(THEME_KEY);
  return stored === null ? "system" : stored;
}

function setTheme(id) {
  writeStored(THEME_KEY, id);
  applyTheme(id);
}

export function cycleTheme() {
  const index = THEMES.findIndex((item) => item.id === currentTheme());
  const next = THEMES[(index + 1) % THEMES.length];
  setTheme(next.id);
  return next.label;
}

export function startTheme() {
  applyTheme(currentTheme());
  darkQuery.addEventListener("change", () => {
    if (currentTheme() === "system") {
      applyTheme("system");
    }
  });
}