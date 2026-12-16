// 浮层焦点管理：浮层打开时聚焦内部控件，关闭后还给触发元素，Tab 在浮层内循环。

const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export function focusableNodes(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter(
    (node) => node.getClientRects().length > 0,
  );
}

function visibleOverlay() {
  const nodes = document.querySelectorAll(".overlay:not([hidden])");
  return nodes.length === 0 ? null : nodes[nodes.length - 1];
}

export function bindOverlayFocus() {
  let current = null;
  let returnFocus = null;
  let lastOutside = null;

  // 记录最后一次在浮层外获得焦点/被点击的控件，供浮层内部同步聚焦（如 PIN、搜索框）
  // 时仍能正确归还焦点。
  const rememberOutside = (target) => {
    if (
      target instanceof HTMLElement
      && target !== document.body
      && !target.closest(".overlay")
    ) {
      lastOutside = target;
    }
  };
  document.addEventListener("focusin", (event) => rememberOutside(event.target), true);
  document.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    const control = event.target.closest("button, a[href], input, select, textarea, [tabindex]");
    if (control !== null) {
      rememberOutside(control);
    }
  }, true);

  const sync = () => {
    const overlay = visibleOverlay();
    if (overlay === current) {
      return;
    }
    if (overlay !== null) {
      const active = document.activeElement;
      const outside = active instanceof HTMLElement
        && active !== document.body
        && !active.closest(".overlay");
      if (outside) {
        returnFocus = active;
      } else if (
        (returnFocus === null || !returnFocus.isConnected)
        && lastOutside instanceof HTMLElement
        && lastOutside.isConnected
        && !overlay.contains(lastOutside)
      ) {
        returnFocus = lastOutside;
      }
      requestAnimationFrame(() => {
        if (overlay.hidden || overlay.contains(document.activeElement)) {
          return;
        }
        const nodes = focusableNodes(overlay);
        if (nodes.length > 0) {
          nodes[0].focus({ preventScroll: true });
        } else {
          overlay.tabIndex = -1;
          overlay.focus({ preventScroll: true });
        }
      });
    } else if (returnFocus instanceof HTMLElement && returnFocus.isConnected) {
      returnFocus.focus({ preventScroll: true });
      returnFocus = null;
      lastOutside = null;
    }
    current = overlay;
  };

  const observer = new MutationObserver(sync);
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") {
      return;
    }
    const overlay = visibleOverlay();
    if (overlay === null) {
      return;
    }
    const nodes = focusableNodes(overlay);
    if (nodes.length === 0) {
      event.preventDefault();
      overlay.tabIndex = -1;
      overlay.focus();
      return;
    }
    const active = document.activeElement;
    const index = nodes.indexOf(active);
    if (!overlay.contains(active) || index === -1) {
      event.preventDefault();
      nodes[0].focus();
      return;
    }
    if (!event.shiftKey && index === nodes.length - 1) {
      event.preventDefault();
      nodes[0].focus();
    } else if (event.shiftKey && index === 0) {
      event.preventDefault();
      nodes[nodes.length - 1].focus();
    }
  });
}
