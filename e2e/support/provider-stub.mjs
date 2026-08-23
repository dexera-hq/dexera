import { createServer } from "node:http";

const hostname = "127.0.0.1";
const port = Number(process.env.E2E_PROVIDER_PORT ?? 8790);

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("E2E_PROVIDER_PORT must be an integer between 1 and 65535");
}

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
    return;
  }

  if (request.method === "POST" && request.url === "/emails") {
    request.resume();
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ id: "email_e2e" }));
    return;
  }

  request.resume();
  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "unexpected_provider_request" }));
});

server.listen(port, hostname);

function close() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", close);
process.on("SIGTERM", close);
