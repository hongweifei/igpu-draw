// 移动端浮层交互：
// 1. 手机视口下，弹窗可从顶部把手/标题区域向下拖动关闭（未超过阈值回弹）。
// 2. 点击浮层背景关闭（若该浮层自己的处理器没有关闭它，则触发其关闭按钮）。
// 3. 同步 body.overlay-open，供样式层处理全局状态。

const sheetQuery = window.matchMedia("(max-width: 720px)");
const INTERACTIVE = "button, a, input, select, textarea, label, [contenteditable='true'], [role='button']";

function closeButtonFor(overlay) {
  return overlay.querySelector(
    'button[aria-label*="关闭"], .settings-head > .icon-button, .modal-head .icon-button',
  );
}

function bindDrag(overlay, panel, { handleHeight = 42, headerSelector = ".modal-head, .settings-head", onClose }) {
  let drag = null;

  const finish = (event) => {
    if (drag === null || event.pointerId !== drag.id) {
      return;
    }
    const elapsed = Math.max(1, performance.now() - drag.startTime);
    const velocity = drag.dy / elapsed;
    const shouldClose = drag.dy > 110 || (drag.dy > 30 && velocity > 0.55);
    drag = null;
    panel.classList.remove("sheet-dragging");
    panel.style.transition = "";
    panel.style.transform = "";
    if (shouldClose) {
      if (onClose !== undefined) {
        onClose();
      } else {
        const button = closeButtonFor(overlay);
        if (button !== null) {
          button.click();
        } else {
          overlay.hidden = true;
        }
      }
    }
  };

  panel.addEventListener("pointerdown", (event) => {
    if (!sheetQuery.matches || overlay.hidden) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    if (event.target.closest(INTERACTIVE) !== null) {
      return;
    }
    const rect = panel.getBoundingClientRect();
    const offsetY = event.clientY - rect.top;
    const inHeader = headerSelector !== null && event.target.closest(headerSelector) !== null;
    if (offsetY > handleHeight && !inHeader) {
      return;
    }
    drag = {
      id: event.pointerId,
      startY: event.clientY,
      startTime: performance.now(),
      dy: 0,
    };
    try {
      panel.setPointerCapture?.(event.pointerId);
    } catch {
      // 合成指针事件或指针已释放时忽略捕获失败。
    }
    panel.classList.add("sheet-dragging");
    panel.style.transition = "none";
  });

  panel.addEventListener("pointermove", (event) => {
    if (drag === null || event.pointerId !== drag.id) {
      return;
    }
    drag.dy = Math.max(-12, event.clientY - drag.startY);
    panel.style.transform = `translateY(${Math.max(0, drag.dy)}px)`;
    if (drag.dy > 4) {
      event.preventDefault();
    }
  });

  panel.addEventListener("pointerup", finish);
  panel.addEventListener("pointercancel", finish);
  panel.addEventListener("lostpointercapture", (event) => {
    if (drag !== null) {
      finish(event);
    }
  });
}

export function startSheets() {
  const overlays = [...document.querySelectorAll(".overlay")];

  for (const overlay of overlays) {
    const modal = overlay.querySelector(":scope > .modal");
    if (modal !== null) {
      bindDrag(overlay, modal, {
        handleHeight: 44,
        headerSelector: ".modal-head, .settings-head",
      });
    }

    // 背景点击关闭：已有处理器的浮层会先关闭自己，这里会因 hidden 直接返回。
    overlay.addEventListener("click", (event) => {
      if (event.target !== overlay || overlay.hidden) {
        return;
      }
      const button = closeButtonFor(overlay);
      if (button !== null) {
        button.click();
      }
    });
  }

  // 模型选择面板（手机底部弹层）支持从顶部把手向下拖动关闭。
  const picker = document.getElementById("modelPicker");
  const pickerPanel = document.getElementById("modelPickerPanel");
  if (picker !== null && pickerPanel !== null) {
    const fakeOverlay = {
      get hidden() {
        return pickerPanel.hidden;
      },
    };
    bindDrag(fakeOverlay, pickerPanel, {
      handleHeight: 28,
      headerSelector: null,
      onClose: () => {
        document.getElementById("modelPickerToggle")?.click();
      },
    });
  }

  const sync = () => {
    const open = overlays.some((overlay) => !overlay.hidden);
    document.body.classList.toggle("overlay-open", open);
  };
  const observer = new MutationObserver(sync);
  for (const overlay of overlays) {
    observer.observe(overlay, { attributes: true, attributeFilter: ["hidden"] });
  }
  sync();
}
