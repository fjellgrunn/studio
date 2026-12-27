import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { decisionServer } from "@fjell/decisions/mcp";
import { open } from "./setup.mjs";
const host = open();
const { server } = decisionServer(host, { goal: 0, portfolio: [1, 2] });
await server.connect(new StdioServerTransport());
