import { fileURLToPath } from 'node:url';
// Print only the executable and path. Credentials are inherited from the host.
const entry=fileURLToPath(new URL('./server.mjs',import.meta.url));
console.log(JSON.stringify({mcpServers:{omnirouter:{command:process.execPath,args:[entry]}}},null,2));
