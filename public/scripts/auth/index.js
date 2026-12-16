// 登录、初始化与注册界面。认证成功会写入 Cookie 并重新加载应用。

import { getJson, postJson } from "../core/api.js";
import { create } from "../core/ui.js";

const overlay = document.getElementById("authOverlay");
const card = document.getElementById("authCard");
let status = null;

function passwordToggle(input) {
  const toggle = create("button", "auth-password-toggle", "显示");
  toggle.type = "button";
  toggle.setAttribute("aria-label", "显示密码");
  toggle.setAttribute("aria-pressed", "false");
  toggle.addEventListener("click", () => {
    const reveal = input.type === "password";
    input.type = reveal ? "text" : "password";
    toggle.textContent = reveal ? "隐藏" : "显示";
    toggle.setAttribute("aria-label", reveal ? "隐藏密码" : "显示密码");
    toggle.setAttribute("aria-pressed", String(reveal));
    input.focus({ preventScroll: true });
  });
  return toggle;
}

function field(label, name, type, autocomplete, { enterHint = "next", describedBy = "" } = {}) {
  const wrapper = create("label", "auth-field");
  wrapper.append(create("span", "auth-field-label", label));
  const control = create("span", "auth-control");
  const input = create("input");
  input.type = type;
  input.name = name;
  input.autocomplete = autocomplete;
  input.autocapitalize = "none";
  input.spellcheck = false;
  input.enterKeyHint = enterHint;
  input.required = true;
  if (describedBy !== "") {
    input.setAttribute("aria-describedby", describedBy);
  }
  if (type === "password") {
    control.classList.add("has-toggle");
    control.append(input, passwordToggle(input));
  } else {
    control.append(input);
  }
  wrapper.append(control);
  return wrapper;
}

function brand() {
  const brand = create("div", "auth-brand");
  const mark = create("span", "auth-brand-mark", "D");
  mark.setAttribute("aria-hidden", "true");
  const copy = create("div", "auth-brand-copy");
  copy.append(create("strong", "", "iGPU Draw"));
  copy.append(create("span", "", "LOCAL IMAGE GENERATION"));
  brand.append(mark, copy);
  return brand;
}

function clearError(form) {
  const error = form.querySelector(".auth-error");
  if (error !== null) {
    error.textContent = "";
  }
  for (const input of form.querySelectorAll("[aria-invalid='true']")) {
    input.removeAttribute("aria-invalid");
  }
}

function showError(form, message, focusName = "") {
  const error = form.querySelector(".auth-error");
  if (error !== null) {
    error.textContent = message;
  }
  const inputs = [...form.querySelectorAll("input")];
  for (const input of inputs) {
    input.setAttribute("aria-invalid", "true");
  }
  const focus = focusName === ""
    ? inputs[0]
    : inputs.find((input) => input.name === focusName) ?? inputs[0];
  focus?.focus({ preventScroll: true });
}

function showAuth() {
  overlay.hidden = false;
  document.body.classList.add("auth-locked");
}

function hideAuth() {
  overlay.hidden = true;
  document.body.classList.remove("auth-locked");
}

function authForm({ title, subtitle, mode, submitLabel }) {
  card.innerHTML = "";
  const heading = create("h1", "", title);
  heading.id = "authTitle";
  card.append(brand(), heading, create("p", "auth-subtitle", subtitle));
  const form = create("form", "auth-form");
  form.noValidate = true;
  form.setAttribute("aria-labelledby", "authTitle");
  const error = create("p", "auth-error");
  error.id = "authError";
  error.setAttribute("role", "alert");
  error.setAttribute("aria-live", "assertive");

  if (mode === "login") {
    form.append(
      field("用户名", "name", "text", "username", { describedBy: "authError" }),
      field("密码", "password", "password", "current-password", {
        enterHint: "go",
        describedBy: "authError",
      }),
    );
  } else {
    form.append(
      field("用户名", "name", "text", "username", { describedBy: "authError" }),
      field("密码", "password", "password", "new-password", { describedBy: "authError" }),
      field("确认密码", "confirm", "password", "new-password", {
        enterHint: "go",
        describedBy: "authError",
      }),
    );
  }

  form.append(error);
  const actions = create("div", "auth-actions");
  const submit = create("button", "primary auth-submit", submitLabel);
  submit.type = "submit";
  actions.append(submit);
  if (mode === "login" && status.registrationAllowed) {
    const register = create("button", "auth-link", "创建新账号");
    register.type = "button";
    register.addEventListener("click", () => authForm({
      title: "创建账号",
      subtitle: "新账号默认为成员，拥有独立的内容库、工作流与设置；管理员可以调整角色。",
      mode: "register",
      submitLabel: "创建并登录",
    }));
    actions.append(register);
  } else if (mode === "register") {
    const login = create("button", "auth-link", "返回登录");
    login.type = "button";
    login.addEventListener("click", () => authForm({
      title: "登录",
      subtitle: "登录后继续使用你的内容库、工作流与设置。",
      mode: "login",
      submitLabel: "登录",
    }));
    actions.append(login);
  }
  form.append(actions);

  form.addEventListener("input", (event) => {
    if (event.target instanceof HTMLInputElement) {
      event.target.removeAttribute("aria-invalid");
      const current = form.querySelector(".auth-error");
      if (current !== null && current.textContent !== "") {
        current.textContent = "";
      }
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError(form);
    const name = form.elements.name.value.trim();
    const password = form.elements.password.value;
    if (name === "") {
      showError(form, "请输入用户名", "name");
      return;
    }
    if (password === "") {
      showError(form, "请输入密码", "password");
      return;
    }
    if (mode !== "login" && password !== form.elements.confirm.value) {
      showError(form, "两次输入的密码不一致", "confirm");
      return;
    }
    if (submit.disabled) {
      return;
    }
    const idleLabel = submit.textContent;
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    submit.textContent = mode === "login" ? "正在登录…" : "正在创建…";
    error.textContent = "";
    try {
      await postJson(`/api/auth/${mode === "login" ? "login" : mode === "register" ? "register" : "setup"}`, {
        name,
        password,
      });
      window.location.reload();
    } catch (caught) {
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
      submit.textContent = idleLabel;
      showError(form, caught.message, mode === "login" ? "password" : "name");
    }
  });
  card.append(form);

  // 触屏设备不自动聚焦，避免一打开页面就弹出键盘遮挡表单。
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  if (!coarse) {
    requestAnimationFrame(() => form.querySelector("input")?.focus());
  }
}

export async function startAuth() {
  try {
    status = await getJson("/api/auth/me");
  } catch (error) {
    showAuth();
    card.innerHTML = "";
    card.append(brand(), create("h1", "", "无法连接服务"), create("p", "auth-subtitle", error.message));
    return null;
  }
  if (status.authenticated) {
    hideAuth();
    return status;
  }
  showAuth();
  if (status.setupRequired) {
    authForm({
      title: "初始化首个账号",
      subtitle: "这是首次启用账号认证。首个账号自动成为管理员，当前本地内容会保留给这个账号。",
      mode: "setup",
      submitLabel: "创建管理员账号",
    });
  } else {
    authForm({
      title: "登录",
      subtitle: "登录后继续使用你的内容库、工作流与设置。",
      mode: "login",
      submitLabel: "登录",
    });
  }
  return null;
}
