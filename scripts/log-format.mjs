import { stripVTControlCharacters } from "node:util";

/**
 * Turns raw service output into readable terminal lines for `pnpm dev`. The log files keep the
 * raw output; this only decides what the terminal shows. It returns undefined for lines that
 * repeat something the runner already prints or that only matter to wrangler and Next.
 */

/** Startup chatter, matched against the trimmed line without terminal escapes. */
const NOISE = {
  api: [
    /^⛅️ wrangler/,
    /^─+$/,
    /^\[custom build\]\s*$/,
    /^\[custom build\]\s+(Compiling|Running:|\[INFO\]|⚡ Done)/,
    /^\[custom build\]\s+\S+\.js\s+[\d.]+[kmg]?b$/i,
    /^Using (secrets|vars) defined in /,
    /^Your Worker has access to the following bindings:/,
    /^Binding\s+Resource\s+Mode$/,
    /^env\.\S+ .*\s(local|remote)$/,
    /^⎔ Starting local server/,
    /Scheduled Workers are not automatically triggered/,
    /^To manually trigger a scheduled event/,
    /^For more details, see /,
    /cdn-cgi\//,
    /^Wrangler detected this dev session/,
    /^The Local Explorer API/,
    /^Useful routes:/,
    /^If the routes above/,
    // The runner prints readiness, and the Worker logs each request itself with its status.
    /^\[wrangler:info\] (Ready on |[A-Z]+ \/)/,
  ],
  web: [
    /^\$ next /,
    /^▲ Next\.js/,
    /^- (Local|Network|Environments?):/,
    /^✓ (Starting|Ready in|Running next\.config)/,
  ],
};

const SERVICE_STYLE = { api: "cyan", web: "magenta" };
const LEVEL_STYLE = { ERROR: "red", WARN: "yellow", DEBUG: "dim", TRACE: "dim" };
const NEXT_REQUEST = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) (\S+) (\d{3}) in (\S+)/;

/** Removes escapes and control characters so logged values cannot drive the terminal. */
function clean(value) {
  return stripVTControlCharacters(String(value))
    .replaceAll("\t", "  ")
    .replace(/\p{Cc}/gu, "");
}

function statusStyle(status) {
  if (status >= 500) return "red";
  if (status >= 400) return "yellow";
  if (status >= 300) return "cyan";
  return "green";
}

function duration(microseconds) {
  return microseconds < 1000 ? "<1ms" : `${Math.round(microseconds / 1000)}ms`;
}

/**
 * @param {object} [options]
 * @param {(format: string | string[], text: string) => string} [options.style] Applies a
 *   `util.styleText` format; the default leaves text plain.
 * @param {() => Date} [options.now]
 */
export function createLogFormatter({ style = (_, text) => text, now = () => new Date() } = {}) {
  const line = (service, body) => {
    const time = now().toTimeString().slice(0, 8);
    return `${style("dim", time)} ${style(SERVICE_STYLE[service] ?? "dim", service.padEnd(3))}  ${body}`;
  };
  const request = (method, path, status, took) =>
    `${method.padEnd(6)} ${path} ${style(statusStyle(status), String(status))} ${style("dim", took)}`;
  const fieldList = (fields) =>
    Object.entries(fields)
      .map(([key, value]) => {
        const text = clean(typeof value === "string" ? value : JSON.stringify(value));
        return ` ${style("dim", `${clean(key)}=`)}${/\s/.test(text) ? JSON.stringify(text) : text}`;
      })
      .join("");

  /** A tracing event from the API Worker (see apps/api/src/telemetry.rs). */
  const apiEvent = (event) => {
    const { message, ...fields } = event.fields ?? {};
    const span = event.span ?? {};
    if (message === "request_completed" && span.method && span.route) {
      // The runner polls readiness on start; only a failing probe is worth showing.
      if (span.route === "/readyz" && fields.status === 200) return undefined;
      return request(
        clean(span.method),
        clean(span.route),
        Number(fields.status),
        duration(Number(fields.duration_us)),
      );
    }
    if (message === "local_sign_in_code") {
      return `${style("bold", "Sign-in code")} for ${clean(fields.to)}: ${style(["bold", "green"], clean(fields.code))}`;
    }
    const level = clean(event.level ?? "INFO").toUpperCase();
    const tag = level === "INFO" ? "" : `${style(LEVEL_STYLE[level] ?? "dim", level)} `;
    const where = span.route ? style("dim", ` · ${clean(span.method)} ${clean(span.route)}`) : "";
    return `${tag}${clean(message ?? "event")}${fieldList(fields)}${where}`;
  };

  /** An event from apps/web/src/lib/server/log.ts; they report degraded responses. */
  const webEvent = ({ event, ...fields }) =>
    `${style("yellow", "WARN")} ${clean(event)}${fieldList(fields)}`;

  const plain = (text) => {
    const bare = text.trim();
    if (/^(✘|⨯|error\b|\[ERROR\])/i.test(bare)) return style("red", text);
    if (/^(▲|⚠|warning\b|\[WARNING\])/i.test(bare)) return style("yellow", text);
    return text;
  };

  /** Formats one line of a service's output, or returns undefined to hide it. */
  return (service, raw) => {
    // Keep indentation for display (compiler diagnostics need it) but match without it.
    const shown = clean(raw).trimEnd();
    const text = shown.trim();
    if (!text || NOISE[service]?.some((pattern) => pattern.test(text))) return undefined;
    if (text.startsWith("{")) {
      try {
        const event = JSON.parse(text);
        if (service === "api" && event.fields) {
          const body = apiEvent(event);
          return body === undefined ? undefined : line(service, body);
        }
        if (service === "web" && typeof event.event === "string")
          return line(service, webEvent(event));
      } catch {
        // Not JSON after all; show it as text.
      }
    }
    const next = service === "web" && NEXT_REQUEST.exec(text);
    if (next) return line(service, request(next[1], next[2], Number(next[3]), next[4]));
    const build = /^\[custom build\]\s+Finished .* in (\S+)$/.exec(text);
    if (build) return line(service, `Worker built in ${build[1]}`);
    return line(service, plain(shown.replace(/^\[custom build\] ?/, "")));
  };
}
