// 轻量的界面构建工具，动态节点统一从这里创建。

export function create(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className !== "") {
    node.className = className;
  }
  if (text !== "") {
    node.textContent = text;
  }
  return node;
}

export function makeButton(text, className, onClick) {
  const button = create("button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

export function makeOption(value, text) {
  const option = create("option", "", text);
  option.value = value;
  return option;
}