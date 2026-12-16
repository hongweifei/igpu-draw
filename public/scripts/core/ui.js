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

// 表单标签：标题 + 控件 + 可选说明。
export function field(label, control, hint = "") {
  const wrapper = create("label", "field");
  wrapper.append(create("span", "field-label", label), control);
  if (hint !== "") {
    wrapper.append(create("span", "hint", hint));
  }
  return wrapper;
}