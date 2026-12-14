// 当前登录账号与角色：界面按角色隐藏管理员入口。

let current = null;

export function setSessionUser(user) {
  current = user;
  document.body.classList.toggle("is-admin", isAdmin());
}

export function currentUser() {
  return current;
}

export function isAdmin() {
  return current?.role === "admin";
}
