import { screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { makeUser } from "../../test/fake-api.js";
import { renderApp } from "../../test/render-app.js";

describe("app shell", () => {
  it("shows a signed-out visitor the landing page at /", async () => {
    renderApp();

    expect(await screen.findByRole("heading", { level: 1, name: /搶低價機票/ })).toBeVisible();
    expect(screen.getAllByRole("link", { name: /登入/ })[0]).toHaveAttribute("href", "/sign-in");
  });

  it("takes a returning User straight into the app with the tabs", async () => {
    renderApp({ cookieUser: makeUser("小宇") });

    expect(await screen.findByRole("heading", { name: /小宇/ })).toBeVisible();
    const tabs = within(screen.getByRole("navigation", { name: "底部導覽" }));
    expect(tabs.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "首頁",
      "BETA機票",
      "新增",
      "好康",
      "設定",
    ]);
    expect(tabs.getByRole("link", { name: "機票" })).toHaveAttribute("href", "/flights");
    expect(tabs.getByRole("link", { name: "好康" })).toHaveAttribute("href", "/offers");
    const sidebar = within(screen.getByRole("navigation", { name: "側邊導覽" }));
    expect(sidebar.getByRole("link", { name: "機票" })).toHaveAttribute("href", "/flights");
    expect(sidebar.getByRole("link", { name: "好康" })).toHaveAttribute("href", "/offers");
  });

  it("redirects /stats to /offers", async () => {
    const { router } = renderApp({ path: "/stats", cookieUser: makeUser("小宇") });

    expect(await screen.findByRole("heading", { level: 1, name: "好康" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/offers");
  });

  it("sends a signed-out deep link to sign-in and back after Google sign-in", async () => {
    const user = userEvent.setup();
    const { router } = renderApp({ path: "/groups" });

    await user.click(await screen.findByRole("button", { name: "使用 Google 登入" }));

    expect(await screen.findByRole("heading", { level: 1, name: "我的群組" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/groups");
  });

  it("signs in automatically inside LINE", async () => {
    renderApp({ insideLine: { idToken: "fake|line-1|阿芽" } });

    expect(await screen.findByRole("heading", { name: /阿芽/ })).toBeVisible();
  });

  it("starts LIFF on arrival in LINE even when the session is restored", async () => {
    const { linePrepares } = renderApp({
      cookieUser: makeUser("小宇"),
      insideLine: { idToken: null },
    });

    expect(await screen.findByRole("heading", { name: /小宇/ })).toBeVisible();
    expect(linePrepares.count).toBe(1);
  });

  it("offers LINE and Google outside LINE, with the consent line and no data summary", async () => {
    const { lineLogins } = renderApp({ path: "/sign-in" });

    await userEvent.click(await screen.findByRole("button", { name: "使用 LINE 快速登入" }));

    expect(lineLogins).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "使用 Google 登入" })).toBeVisible();
    expect(screen.queryByText(/名稱與頭像/)).toBeNull();
    expect(screen.getByRole("link", { name: "隱私權政策" })).toHaveAttribute("href", "/privacy");
  });

  it("inside LINE, Google's button explains the outside browser instead of leaving for Google", async () => {
    const user = userEvent.setup();
    const { googleRedirects } = renderApp({ path: "/sign-in", insideLine: { idToken: null } });

    await user.click(await screen.findByRole("button", { name: "使用 Google 登入" }));

    expect(await screen.findByText("請用外部瀏覽器登入 Google")).toBeVisible();
    expect(googleRedirects).toEqual([]);
  });

  it("explains a refused sign-in in zh-TW", async () => {
    renderApp({ path: "/sign-in", insideLine: { idToken: "expired" } });

    expect(await screen.findByRole("alert")).toHaveTextContent("登入沒有成功，請再試一次。");
  });

  it("signs in through the test form only when it is enabled", async () => {
    const user = userEvent.setup();
    renderApp({ path: "/sign-in", testSignIn: true });

    await user.type(await screen.findByLabelText("顯示名稱"), "測試員");
    await user.click(screen.getByRole("button", { name: "測試登入" }));

    expect(await screen.findByRole("heading", { name: /測試員/ })).toBeVisible();
  });

  it("has no test form when it is disabled", async () => {
    renderApp({ path: "/sign-in" });

    expect(await screen.findByRole("button", { name: "使用 LINE 快速登入" })).toBeVisible();
    expect(screen.queryByLabelText("顯示名稱")).toBeNull();
  });

  it("returns to the landing page after signing out", async () => {
    const user = userEvent.setup();
    renderApp({ path: "/settings", cookieUser: makeUser("小宇") });

    await user.click(await screen.findByRole("button", { name: "登出" }));

    expect(await screen.findByRole("heading", { level: 1, name: /搶低價機票/ })).toBeVisible();
  });
});
