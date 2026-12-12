// Node 默认只信任内置根证书；Windows 系统代理与补充根证书需要合并进默认 CA。
//
// Node 22.15+ 提供 setDefaultCACertificates；较旧版本没有这个接口时保持默认行为。
import tls from "node:tls";

let installed = false;

export function installSystemCAs() {
  if (installed || typeof tls.setDefaultCACertificates !== "function") {
    return;
  }
  installed = true;
  try {
    const defaults = tls.getCACertificates("default");
    const system = tls.getCACertificates("system");
    if (Array.isArray(defaults) && Array.isArray(system) && system.length > 0) {
      tls.setDefaultCACertificates([...defaults, ...system]);
    }
  } catch {
    // 系统证书读取失败时保留 Node 默认信任链；上层网络错误会直接显示。
  }
}

