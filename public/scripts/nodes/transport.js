// 计算节点连接方式与硬件名称的统一描述。

export function nodeTransport(node) {
  if (node.local === true || node.transport === "local") {
    return "local";
  }
  return node.transport === "link" ? "link" : "direct";
}

export function transportLabel(node) {
  const transport = nodeTransport(node);
  if (transport === "local") {
    return "本机";
  }
  return transport === "link" ? "反向连接" : "直连";
}

export function hardwareModel(hardware) {
  const vendor = hardware.vendorLabel ?? hardware.vendor ?? "";
  const name = hardware.name ?? "";
  if (name === "") {
    return vendor;
  }
  if (vendor === "" || name.toLowerCase().startsWith(vendor.toLowerCase())) {
    return name;
  }
  return `${vendor} ${name}`;
}
