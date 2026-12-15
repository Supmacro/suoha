import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { createApp } from "vue";
import { createPinia, defineStore } from "pinia";
import App from "./App.vue";
import "./style.css";
export let endpoint = "";
export let auth = "";
export async function connectMobile(address: string, password: string) {
  const url = new URL(address.trim());
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && url.hostname === "127.0.0.1")
  )
    throw Error("远程连接需要 HTTPS");
  if (url.username || url.password) throw Error("请单独填写密码");
  const prev = [endpoint, auth];
  endpoint = url.origin;
  auth = password
    ? "Basic " +
      btoa(
        Array.from(new TextEncoder().encode("suoha:" + password), (c) =>
          String.fromCharCode(c),
        ).join(""),
      )
    : "";
  try {
    const health = await api("health");
    if (!health?.ok) throw Error("未找到 SUOHA 服务");
    localStorage.setItem("suohaAddress", endpoint);
  } catch (e) {
    [endpoint, auth] = prev;
    throw e;
  }
}
export async function api(
  path: string,
  body?: any,
  method = body ? "POST" : "GET",
) {
  if (Capacitor.isNativePlatform()) {
    if (!endpoint) throw Error("请先连接研究服务");
    const result = await CapacitorHttp.request({
      url: endpoint + "/api/" + path,
      method,
      headers: {
        "Content-Type": "application/json",
        ...(auth ? { Authorization: auth } : {}),
      },
      ...(body ? { data: body } : {}),
      disableRedirects: true,
      connectTimeout: 8000,
      readTimeout: 35000,
      responseType: "json",
    });
    if (result.status === 401) throw Error("请检查服务密码");
    if (result.status < 200 || result.status >= 300)
      throw Error(result.data?.error || "连接失败 " + result.status);
    return result.data;
  }
  const r = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const x = await r.json();
  if (!r.ok) throw Error(x.error || "请求失败");
  return x;
}
export const useMarket = defineStore("market", {
  state: () => ({
    m: null,
    themes: [],
    leaders: [],
    signals: [],
    strategies: [],
    error: "",
    stocks: [],
    reviews: [],
    reports: [],
  }),
  actions: {
    async refresh() {
      try {
        const [m, themes, leaders, signals, strategies, reviews, reports] =
          await Promise.all(
            [
              "market/overview",
              "themes/ranking",
              "market/leaderboard",
              "signals",
              "strategies",
              "reviews",
              "backtests",
            ].map((x) => api(x)),
          );
        this.$patch({
          m,
          themes,
          leaders,
          signals,
          strategies,
          reviews,
          reports,
          error: m.error || m.themeError || "",
        });
        if (!this.stocks.length) this.stocks = (await api("stocks")).stocks;
      } catch (e) {
        this.error = e.message;
      }
    },
  },
});
createApp(App).use(createPinia()).mount("#app");
