const { startCloud } = require("./start-cloud");

// Hostinger loads this entry as a module and intercepts its listener.
console.log(JSON.stringify({ event: "hostinger_start", permissions: Boolean(process.permission) }));
startCloud().catch(error => { console.error(error.message); process.exitCode = 1; });
