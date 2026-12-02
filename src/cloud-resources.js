const fs = require("node:fs/promises");
const path = require("node:path");

function effectiveLimits(rows, { maxMemoryBytes = 768 * 1024 ** 2, maxCpuCores = 0.1 } = {}) {
  let memoryBytes = Infinity, cpuCores = Infinity;
  if (!Array.isArray(rows) || !rows.length || rows.length > 33) throw new Error("Missing cloud resource controls.");
  for (const row of rows) {
    const memory = row.memory.trim(), cpu = row.cpu.trim().split(/\s+/);
    if (memory !== "max" && !/^[1-9][0-9]*$/.test(memory)) throw new Error("Invalid cloud memory control.");
    if (cpu.length !== 2 || !/^[1-9][0-9]*$/.test(cpu[1]) || cpu[0] !== "max" && !/^[1-9][0-9]*$/.test(cpu[0])) throw new Error("Invalid cloud CPU control.");
    if (memory !== "max") {
      const bytes = Number(memory);
      if (!Number.isSafeInteger(bytes)) throw new Error("Invalid cloud memory control.");
      memoryBytes = Math.min(memoryBytes, bytes);
    }
    if (cpu[0] !== "max") {
      const quota = Number(cpu[0]), period = Number(cpu[1]);
      if (!Number.isSafeInteger(quota) || !Number.isSafeInteger(period)) throw new Error("Invalid cloud CPU control.");
      cpuCores = Math.min(cpuCores, quota / period);
    }
  }
  if (memoryBytes > maxMemoryBytes || cpuCores > maxCpuCores) throw new Error(`Hosting must enforce at most ${maxMemoryBytes / 1024 ** 2} MiB memory and ${maxCpuCores} CPU core before this process can launch.`);
  return { memoryBytes, cpuCores };
}

async function verifyCloudResources(limits) {
  const membership = await fs.readFile("/proc/self/cgroup", "utf8");
  const unified = membership.trim().split("\n").filter(line => line.startsWith("0::"));
  if (unified.length !== 1) throw new Error("Verified cgroup v2 resource enforcement is required.");
  let relative = unified[0].slice(3);
  if (!/^\/[A-Za-z0-9_./:-]*$/.test(relative) || relative.split("/").some(part => [".", ".."].includes(part))) throw new Error("Invalid process resource-control membership.");
  const rows = [];
  for (;;) {
    const directory = "/sys/fs/cgroup" + (relative === "/" ? "" : relative);
    rows.push({ memory: await fs.readFile(directory + "/memory.max", "utf8"), cpu: await fs.readFile(directory + "/cpu.max", "utf8") });
    if (rows.length > 33) throw new Error("Resource-control ancestry exceeds the inspection limit.");
    if (relative === "/") break;
    relative = path.posix.dirname(relative);
  }
  return effectiveLimits(rows, limits);
}

module.exports = { effectiveLimits, verifyCloudResources };
