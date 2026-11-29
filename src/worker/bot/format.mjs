function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function formatMoscowTime(timestamp) {
  return new Date(timestamp * 1e3).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) + " \xB7 \u041C\u0421\u041A";
}

export { escapeHtml, formatMoscowTime };
